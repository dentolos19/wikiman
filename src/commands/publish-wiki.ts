import * as vscode from "vscode";
import { openAddress, showProblem } from "../messages";
import { describeChanges, escapeLinks, getPageTitle } from "../pages";
import {
  type Change,
  cancelMerge,
  cloneWiki,
  getWikiPage,
  publishChanges,
  pullChanges,
  resolveConflict,
} from "../wiki";
import type { OpenWiki } from "../workspace";

const publishAnyway = "Replace History";

/** Saves open files. Going on without one would publish an older version of it. */
async function savePages(wiki: OpenWiki) {
  await vscode.workspace.saveAll();
  const unsaved = vscode.workspace.textDocuments.find(({ isDirty, uri }) => isDirty && wiki.has(uri));
  if (!unsaved) {
    return true;
  }
  const button = "Open Page";
  const message = escapeLinks(`Couldn't save ${getPageTitle(unsaved.fileName)}. Save it, then try again.`);
  if ((await vscode.window.showWarningMessage(message, button)) === button) {
    await vscode.window.showTextDocument(unsaved);
  }
  return false;
}

export async function publishWiki(wiki: OpenWiki, squash = false) {
  if (wiki.isBusy) {
    return;
  }
  if (!(await savePages(wiki))) {
    return;
  }
  await wiki.refresh();
  if (wiki.status?.merging) {
    // The merge has its own message, and the edits already have one.
    if (await resolveConflicts(wiki)) {
      await publish(wiki, "", false);
    }
    return;
  }
  if (wiki.pending === 0 && !squash) {
    vscode.window.showInformationMessage("There are no changes to publish.");
    return;
  }

  if (squash) {
    const answer = await vscode.window.showWarningMessage(
      `Replace the history of ${wiki.name}?`,
      {
        detail:
          "The pages stay as they are, with your changes. Everyone loses the older versions, and this can't be undone.",
        modal: true,
      },
      publishAnyway,
    );
    if (answer !== publishAnyway) {
      return;
    }
  }

  const message = await vscode.window.showInputBox({
    prompt: "Describe your changes. Everyone can see this in the wiki's history.",
    title: squash ? "Publish as a Single Commit" : "Publish Wiki",
    validateInput: (value) => (value.trim() ? undefined : "Enter a description."),
    value: describeChanges(wiki.status?.changes ?? []),
  });
  if (message) {
    await publish(wiki, message, squash);
  }
}

async function publish(wiki: OpenWiki, message: string, squash: boolean): Promise<void> {
  try {
    const result = await wiki.run("Publishing", () =>
      wiki.reach((git) => publishChanges({ directory: wiki.directory, git, message, squash })),
    );
    if (result === "published") {
      const button = "View on GitHub";
      if ((await vscode.window.showInformationMessage(`Published ${wiki.name}.`, button)) === button) {
        await openAddress(getWikiPage(wiki.name));
      }
    } else if (result === "unchanged") {
      vscode.window.showInformationMessage("There are no changes to publish.");
    } else if (result === "conflict") {
      if (await resolveConflicts(wiki)) {
        await publish(wiki, message, squash);
      }
    } else if (result === "blocked") {
      showReplacedHistory();
    }
  } catch (error) {
    await showProblem({
      action: "publish the wiki",
      directory: wiki.directory,
      error,
      name: wiki.name,
      retry: () => publish(wiki, message, squash),
    });
  }
}

function showReplacedHistory() {
  vscode.window.showWarningMessage(
    "Someone replaced the wiki's history on GitHub and changed pages that you edited. Copy your edits somewhere else, discard them here, then get the latest changes.",
  );
}

/** Settles what it can by asking. Returns false while pages still have text to choose from. */
async function resolveConflicts(wiki: OpenWiki) {
  for (const conflict of wiki.conflicts.filter(({ choice }) => choice)) {
    if (!(await chooseSide(wiki, conflict))) {
      return false;
    }
  }

  const [conflict] = wiki.conflicts;
  if (!conflict) {
    return true;
  }
  await vscode.window.showTextDocument(wiki.getUri(conflict.file));
  // The view says what to do next, since longer notifications are cut off.
  const subject = wiki.conflicts.length === 1 ? getPageTitle(conflict.file) : `${wiki.conflicts.length} pages`;
  vscode.window.showWarningMessage(escapeLinks(`${subject} changed on GitHub too. Choose what to keep.`));
  return false;
}

/** Asks which version of a page to keep when there is no text to combine. */
export async function chooseSide(wiki: OpenWiki, conflict: Change) {
  const title = getPageTitle(conflict.file);
  const [message, mine, github] = {
    deletedHere: [`You deleted ${title}, but it was changed on GitHub.`, "Delete Page", "Keep GitHub's Version"],
    deletedOnGitHub: [`${title} was deleted on GitHub, but you changed it.`, "Keep My Version", "Delete Page"],
    notText: [`${title} was also changed on GitHub.`, "Keep My Version", "Keep GitHub's Version"],
  }[conflict.choice ?? "notText"];
  const answer = await vscode.window.showWarningMessage(message, { modal: true }, mine, github);
  if (!answer) {
    return false;
  }
  try {
    await resolveConflict(wiki.git, conflict, answer === mine ? "mine" : "github");
    return true;
  } catch (error) {
    await showProblem({
      action: `settle ${title}`,
      directory: wiki.directory,
      error,
      name: wiki.name,
      retry: () => chooseSide(wiki, conflict),
    });
    return false;
  } finally {
    await wiki.refresh();
  }
}

export async function cancelPublish(wiki: OpenWiki) {
  const button = "Cancel Merge";
  const answer = await vscode.window.showWarningMessage(
    "Go back to your own version of the pages?",
    { detail: "What you changed since the conflict will be lost.", modal: true },
    button,
  );
  if (answer !== button) {
    return;
  }
  try {
    await wiki.run("Canceling", () => cancelMerge(wiki.git));
  } catch (error) {
    await showProblem({
      action: "cancel the merge",
      directory: wiki.directory,
      error,
      name: wiki.name,
      retry: () => cancelPublish(wiki),
    });
  }
}

export async function getLatestChanges(wiki: OpenWiki): Promise<void> {
  if (wiki.isBusy) {
    return;
  }
  if (!(await savePages(wiki))) {
    return;
  }
  try {
    const result = await wiki.run("Getting Changes", () => wiki.reach(pullChanges));
    if (result === "current") {
      vscode.window.setStatusBarMessage("$(check) The wiki is up to date", 4000);
    } else if (result === "updated") {
      vscode.window.setStatusBarMessage("$(check) Got the latest changes", 4000);
    } else if (result === "conflict") {
      await resolveConflicts(wiki);
    } else if (result === "blocked") {
      const button = "Publish Wiki";
      const message = "GitHub has newer versions of pages that you edited. Publish your changes to combine them.";
      if ((await vscode.window.showWarningMessage(message, button)) === button) {
        await publishWiki(wiki);
      }
    }
  } catch (error) {
    await showProblem({
      action: "get the latest changes",
      directory: wiki.directory,
      error,
      name: wiki.name,
      retry: () => getLatestChanges(wiki),
    });
  }
}

/** Finishes a download that an earlier version of the extension, or a lost connection, left undone. */
export async function downloadOpenWiki(wiki: OpenWiki): Promise<void> {
  try {
    await wiki.run("Downloading", () => wiki.download((options) => cloneWiki(wiki.directory, wiki.name, options)));
  } catch (error) {
    await showProblem({ action: "download the wiki", error, name: wiki.name, retry: () => downloadOpenWiki(wiki) });
  }
}
