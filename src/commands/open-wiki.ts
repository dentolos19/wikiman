import * as fs from "node:fs/promises";
import * as vscode from "vscode";
import { runGit } from "../git";
import { getSession, getWikiRepos } from "../github";
import { showProblem } from "../messages";
import { addWiki, getStoredWiki, getWikiDirectory, listWikis } from "../store";
import { cloneWiki, getStatus, isWikiDownloaded, type RunGit } from "../wiki";
import { getGitPath, useAccount } from "../workspace";

export type StoreContext = {
  log: vscode.LogOutputChannel;
  /** The wiki in this window. */
  openName?: string;
  /** Remembers a new wiki, so its window can show the pages. */
  setNewWiki: (name: string) => Thenable<void>;
  storePath: string;
};

type Item = vscode.QuickPickItem & { action?: "retry" | "signIn"; name?: string };

const newWindowButton: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon("empty-window"),
  tooltip: "Open in New Window",
};

export default async function openWiki(context: StoreContext) {
  const choice = await chooseWiki(context);
  if (choice) {
    await openWikiByName(context, choice.name, { newWindow: choice.newWindow });
  }
}

/** Shows the wikis on this computer right away, while the ones on GitHub load. */
async function chooseWiki({ log, storePath }: StoreContext) {
  const stored = await listWikis(storePath);
  if (stored.length === 0 && !(await getSession({ createIfNone: true }))) {
    return;
  }

  const picker = vscode.window.createQuickPick<Item>();
  const local: Item[] = stored.map(({ name }) => ({
    buttons: [newWindowButton],
    iconPath: new vscode.ThemeIcon("book"),
    label: name,
    name,
  }));
  if (local.length > 0) {
    local.unshift({ kind: vscode.QuickPickItemKind.Separator, label: "On This Computer" });
  }
  picker.items = local;
  picker.keepScrollPosition = true;
  picker.matchOnDescription = true;
  picker.matchOnDetail = true;
  picker.placeholder = "Choose a repository to edit its wiki";
  picker.title = "Open Wiki";

  let isClosed = false;
  const showRemote = (remote: Item[]) => {
    if (!isClosed) {
      // What the user typed while the list loaded would hide these.
      const items = remote.map((item) => ({ ...item, alwaysShow: item.action !== undefined }));
      const [active] = picker.activeItems;
      const separator = { kind: vscode.QuickPickItemKind.Separator, label: "On GitHub" };
      picker.items = local.length > 0 ? [...local, separator, ...items] : items;
      if (active) {
        picker.activeItems = [active];
      }
    }
  };
  const load = async () => {
    const session = await getSession();
    if (!session) {
      showRemote([{ action: "signIn", iconPath: new vscode.ThemeIcon("github"), label: "Sign In to GitHub" }]);
      return;
    }
    picker.busy = true;
    try {
      const names = new Set(stored.map(({ name }) => name.toLowerCase()));
      const repos = (await getWikiRepos(session.accessToken)).filter(
        ({ full_name }) => !names.has(full_name.toLowerCase()),
      );
      showRemote(
        repos.length > 0
          ? repos.map((repo) => ({
              buttons: [newWindowButton],
              detail: repo.description ?? undefined,
              iconPath: new vscode.ThemeIcon(repo.private ? "lock" : "repo"),
              label: repo.full_name,
              name: repo.full_name,
            }))
          : [
              {
                action: "retry",
                detail: "Turn on Wikis in a repository's settings on GitHub, then choose this to look again.",
                iconPath: new vscode.ThemeIcon("refresh"),
                label: "No Other Repositories with a Wiki",
              },
            ],
      );
    } catch (error) {
      log.warn(`Couldn't load the repositories: ${error instanceof Error ? error.message : error}`);
      const isSignInProblem = (error as { status?: number }).status === 401;
      showRemote([
        isSignInProblem
          ? {
              action: "signIn",
              detail: "Your GitHub session has ended.",
              iconPath: new vscode.ThemeIcon("github"),
              label: "Sign In to GitHub Again",
            }
          : {
              action: "retry",
              detail: "Couldn't load your repositories from GitHub. Check your connection.",
              iconPath: new vscode.ThemeIcon("refresh"),
              label: "Try Again",
            },
      ]);
    } finally {
      picker.busy = false;
    }
  };

  return new Promise<{ name: string; newWindow: boolean } | undefined>((resolve) => {
    const finish = (choice?: { name: string; newWindow: boolean }) => {
      isClosed = true;
      resolve(choice);
      picker.dispose();
    };
    picker.onDidHide(() => finish());
    picker.onDidTriggerItemButton(({ item }) => item.name && finish({ name: item.name, newWindow: true }));
    picker.onDidAccept(async () => {
      const [item] = picker.selectedItems;
      if (item?.name) {
        finish({ name: item.name, newWindow: false });
      } else if (item?.action === "retry") {
        await load();
      } else if (item?.action === "signIn") {
        // Signing in shows its own dialog, which closes the picker.
        const isAgain = item.label.endsWith("Again");
        finish();
        if (await getSession(isAgain ? { forceNewSession: true } : { createIfNone: true })) {
          await vscode.commands.executeCommand("wikiman.openWiki");
        }
      }
    });
    picker.show();
    void load();
  });
}

type OpenOptions = {
  newWindow?: boolean;
  /** Downloads the wiki again, and replaces the one on this computer once that worked. */
  replace?: boolean;
};

export async function openWikiByName(context: StoreContext, name: string, options: OpenOptions = {}) {
  const { log, setNewWiki, storePath } = context;
  const { newWindow = false, replace = false } = options;
  try {
    let workspacePath = replace ? undefined : (await getStoredWiki(storePath, name))?.workspacePath;
    if (!workspacePath) {
      workspacePath = await downloadWiki(storePath, name, log, replace);
      await setNewWiki(name);
      await vscode.commands.executeCommand("wikiman.refreshWikis");
    }
    await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(workspacePath), {
      forceNewWindow: newWindow,
    });
  } catch (error) {
    await showProblem({
      action: "download the wiki",
      // A wiki that was here before had pages, so GitHub not finding it means something else.
      directory: replace ? getWikiDirectory(storePath, name) : undefined,
      error,
      name,
      retry: () => openWikiByName(context, name, options),
    });
  }
}

/** Downloads before anything opens, so a failure leaves the user where they were. */
async function downloadWiki(storePath: string, name: string, log: vscode.LogOutputChannel, replace: boolean) {
  return vscode.window.withProgress(
    { cancellable: true, location: vscode.ProgressLocation.Notification, title: `Downloading the wiki of ${name}` },
    async (progress, token) => {
      const controller = new AbortController();
      token.onCancellationRequested(() => controller.abort());
      let reported = 0;
      const onProgress = (percent: number) => {
        progress.report({ increment: percent - reported });
        reported = percent;
      };
      return addWiki(
        storePath,
        name,
        (directory) =>
          useAccount(log, (options) =>
            cloneWiki(directory, name, { ...options, onProgress, signal: controller.signal }),
          ),
        replace,
      );
    },
  );
}

/** Runs Git in a wiki that isn't open. */
export async function getLocalGit(directory: string): Promise<RunGit> {
  const path = await getGitPath();
  return (args, options) => runGit(args, { directory, path, ...options });
}

/** Counts what would be lost by deleting a wiki. Undefined means that it could not be read. */
export async function countChanges(directory: string) {
  if (!isWikiDownloaded(directory)) {
    // Nothing can be compared yet, so only an empty folder has nothing to lose.
    const files = await fs.readdir(directory).catch(() => []);
    return files.some((file) => file !== ".git") ? undefined : 0;
  }
  try {
    const { ahead, changes } = await getStatus(await getLocalGit(directory));
    return changes.length || (ahead > 0 ? 1 : 0);
  } catch {
    return undefined;
  }
}
