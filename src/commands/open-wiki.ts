import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { runGit } from "../git";
import { getSession, getWikiRepos } from "../github";
import { showProblem } from "../messages";
import { createWorkspace, getStoredWiki, getWikiDirectory, listWikis, removeWiki } from "../store";
import { cloneWiki, getStatus } from "../wiki";
import { useAccount } from "../workspace";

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
    await openWikiByName(context, choice.name, choice.newWindow);
  }
}

/** Shows the wikis on this computer right away, while the ones on GitHub load. */
async function chooseWiki({ storePath }: StoreContext) {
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
  const showRemote = (items: Item[]) => {
    if (!isClosed) {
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

export async function openWikiByName(context: StoreContext, name: string, newWindow = false) {
  const { log, setNewWiki, storePath } = context;
  try {
    let workspacePath = (await getStoredWiki(storePath, name))?.workspacePath;
    if (!workspacePath) {
      workspacePath = await downloadWiki(storePath, name, log);
      await setNewWiki(name);
      await vscode.commands.executeCommand("wikiman.refreshWikis");
    }
    await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(workspacePath), {
      forceNewWindow: newWindow,
    });
  } catch (error) {
    await showProblem({
      action: "download the wiki",
      error,
      name,
      retry: () => openWikiByName(context, name, newWindow),
    });
  }
}

/** Downloads before anything opens, so a failure leaves the user where they were. */
async function downloadWiki(storePath: string, name: string, log: vscode.LogOutputChannel) {
  const directory = getWikiDirectory(storePath, name);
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
      // An interrupted download can leave files behind.
      await removeWiki(storePath, name);
      await vscode.workspace.fs.createDirectory(vscode.Uri.file(directory));
      try {
        await useAccount(log, (options) =>
          cloneWiki(directory, name, { ...options, onProgress, signal: controller.signal }),
        );
        return await createWorkspace(storePath, name);
      } catch (error) {
        await removeWiki(storePath, name);
        throw error;
      }
    },
  );
}

/** Counts what would be lost by deleting a wiki. Undefined means that it could not be read. */
export async function countChanges(directory: string) {
  if (!fs.existsSync(path.join(directory, ".git"))) {
    return 0;
  }
  try {
    const { ahead, changes } = await getStatus((args) => runGit(args, { directory }));
    return changes.length || (ahead > 0 ? 1 : 0);
  } catch {
    return undefined;
  }
}
