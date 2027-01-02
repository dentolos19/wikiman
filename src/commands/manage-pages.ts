import { rename } from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { getHost, getWikiPage } from "../hosts";
import { count, openAddress, showProblem } from "../messages";
import {
  checkPageTitle,
  escapeLinks,
  findRenamedLinks,
  getPageFile,
  getPageName,
  getPagePath,
  getPageTitle,
  isHomePage,
  isSpecialPage,
} from "../pages";
import { type Change, discardChange, stageRename } from "../wiki";
import type { OpenWiki } from "../workspace";

/** Creates and opens a page, and returns its address unless the user cancels. */
export async function newPage(wiki: OpenWiki, suggestion?: string) {
  const files = wiki.status?.files ?? [];
  const { hasFolders, label } = getHost(wiki.name);
  const title = await vscode.window.showInputBox({
    placeHolder: "Getting Started",
    prompt: `${label} shows this as the page's title.${hasFolders ? " Use a slash to put it in a folder." : ""}`,
    title: "New Page",
    validateInput: (value) => (value ? checkPageTitle(value, files, hasFolders) : undefined),
    value: suggestion,
  });
  if (!title?.trim()) {
    return;
  }

  const uri = wiki.getUri(getPageFile(title));
  const edit = new vscode.WorkspaceEdit();
  // Without overwriting, this fails when a file with the name appears in the meantime.
  edit.createFile(uri, { overwrite: false });
  if (await vscode.workspace.applyEdit(edit)) {
    await vscode.window.showTextDocument(uri);
    await wiki.refresh();
    return uri;
  }
  vscode.window.showErrorMessage(
    escapeLinks(`Couldn't create ${title.trim()}. A file with this name may already exist.`),
  );
}

/** Finds the links to a page, leaving out pages that are too unusual to open as text. */
async function findLinks(wiki: OpenWiki, file: string, newFile: string) {
  const { hasFolders } = getHost(wiki.name);
  const pages = (wiki.status?.files ?? []).filter((page) => /\.(?:markdown|md|mdown|mkdn?)$/i.test(page));
  const found = await Promise.all(
    pages.map(async (page) => {
      try {
        const document = await vscode.workspace.openTextDocument(wiki.getUri(page));
        const source = hasFolders ? page : undefined;
        return { document, links: findRenamedLinks(document.getText(), file, newFile, getWikiPage(wiki.name), source) };
      } catch {
        return undefined;
      }
    }),
  );
  return found.filter((item) => item !== undefined && item.links.length > 0) as Exclude<
    (typeof found)[number],
    undefined
  >[];
}

export async function renamePage(wiki: OpenWiki, file: string) {
  const title = getPageTitle(file);
  const { hasFolders, label } = getHost(wiki.name);
  const folder = path.posix.dirname(file);
  const files = (wiki.status?.files ?? []).filter(
    (other) => other !== file && (!hasFolders || path.posix.dirname(other) === folder),
  );
  const newTitle = await vscode.window.showInputBox({
    prompt: `${label} changes the page's address to match.`,
    title: `Rename ${title}`,
    validateInput: (value) => checkPageTitle(value, files),
    value: title,
  });
  if (!newTitle) {
    return;
  }
  const name = getPageName(getPageFile(newTitle));
  if (name === getPageName(file)) {
    return;
  }

  // Keep the page's folder and format.
  const newFile = path.posix.join(folder, name + path.extname(file));
  const pages = await findLinks(wiki, file, newFile);
  const edit = new vscode.WorkspaceEdit();
  if (pages.length > 0) {
    const amount = pages.reduce((sum, { links }) => sum + links.length, 0);
    const update = "Rename and Update Links";
    const answer = await vscode.window.showInformationMessage(
      `Rename ${title} to ${getPageTitle(newFile)}?`,
      {
        detail: `${count(amount, "link")} on ${count(pages.length, "page")} would stop working without an update.`,
        modal: true,
      },
      update,
      "Rename Only",
    );
    if (!answer) {
      return;
    }
    if (answer === update) {
      for (const { document, links } of pages) {
        for (const { end, start, text } of links) {
          edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(end)), text);
        }
      }
    }
  }

  // Pages with other unsaved edits stay unsaved.
  const unsaved = new Set(vscode.workspace.textDocuments.filter(({ isDirty }) => isDirty).map(({ uri }) => uri.fsPath));
  const uri = wiki.getUri(file);
  const newUri = wiki.getUri(newFile);
  // VS Code keeps the first spelling of a path it saw where names ignore case, so it can't change only the case.
  const isCaseChange = file.toLowerCase() === newFile.toLowerCase();
  if (!isCaseChange) {
    edit.renameFile(uri, newUri, { overwrite: false });
  }
  let isRenamed = edit.size === 0 || (await vscode.workspace.applyEdit(edit));
  if (isRenamed && isCaseChange) {
    isRenamed = await rename(uri.fsPath, newUri.fsPath).then(
      () => true,
      () => false,
    );
  }
  if (!isRenamed) {
    vscode.window.showErrorMessage(escapeLinks(`Couldn't rename ${title}.`));
    return;
  }
  for (const document of vscode.workspace.textDocuments) {
    const isLinked = pages.some((page) => page.document.uri.fsPath === document.uri.fsPath);
    const isRenamedPage = document.uri.fsPath === newUri.fsPath && !unsaved.has(uri.fsPath);
    if (document.isDirty && (isRenamedPage || (isLinked && !unsaved.has(document.uri.fsPath)))) {
      await document.save();
    }
  }
  // The page already has its new name, and publishing finds the rename by itself.
  await stageRename(wiki.git, file, newFile).catch(() => {});
  await wiki.refresh();
}

export async function deletePage(wiki: OpenWiki, file: string) {
  const title = getPageTitle(file);
  const pages = (await findLinks(wiki, file, file)).filter(
    ({ document }) => document.uri.fsPath !== wiki.getUri(file).fsPath,
  );
  const kind = wiki.status?.changes.find((change) => change.file === file)?.kind;
  const answer = await vscode.window.showWarningMessage(
    `Delete ${title}?`,
    {
      detail: [
        kind === "new" ? "It was never published." : `${getHost(wiki.name).label} keeps it until you publish.`,
        ...(pages.length > 0 ? [`${count(pages.length, "page")} ${pages.length === 1 ? "links" : "link"} to it.`] : []),
      ].join(" "),
      modal: true,
    },
    "Delete",
  );
  if (answer !== "Delete") {
    return;
  }
  const uri = wiki.getUri(file);
  try {
    await vscode.workspace.fs.delete(uri, { useTrash: true });
  } catch {
    // Remote computers have no trash. Pages without changes can still be restored from the published version.
    const permanent = "Delete Permanently";
    const message = `Couldn't move ${title} to the trash.`;
    const detail = "Your changes to it will be lost.";
    if (kind && (await vscode.window.showWarningMessage(message, { detail, modal: true }, permanent)) !== permanent) {
      return;
    }
    await vscode.workspace.fs.delete(uri);
  }
  await wiki.refresh();
}

export async function discardPage(wiki: OpenWiki, change: Change) {
  const title = getPageTitle(change.file);
  if (change.kind !== "deleted") {
    const answer = await vscode.window.showWarningMessage(
      `Discard your changes to ${title}?`,
      { detail: `It goes back to the version on ${getHost(wiki.name).label}, and this can't be undone.`, modal: true },
      "Discard",
    );
    if (answer !== "Discard") {
      return;
    }
  }
  try {
    const document = vscode.workspace.textDocuments.find(
      ({ isDirty, uri }) => isDirty && uri.fsPath === wiki.getUri(change.file).fsPath,
    );
    // Otherwise, the editor would keep the discarded text.
    await document?.save();
    await wiki.run("Restoring", () => discardChange(wiki.git, change));
  } catch (error) {
    await showProblem({
      action: `restore ${title}`,
      directory: wiki.directory,
      error,
      name: wiki.name,
      retry: () => discardPage(wiki, change),
    });
  }
}

export async function openPageOnline(wiki: OpenWiki, file: string) {
  // On GitHub, the sidebar and similar have no page of their own.
  const names = getHost(wiki.name).hasFolders
    ? getPagePath(file).split("/")
    : isHomePage(file) || isSpecialPage(file)
      ? []
      : [getPageName(file)];
  await openAddress([getWikiPage(wiki.name), ...names.map(encodeURIComponent)].join("/"));
}
