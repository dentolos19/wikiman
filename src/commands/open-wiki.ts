import * as fs from "node:fs/promises";
import * as vscode from "vscode";
import { getDomains, getWikiRepos } from "../accounts";
import { runGit } from "../git";
import { github, gitlab, type Host } from "../hosts";
import { showProblem, showSignIn } from "../messages";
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

type Item = vscode.QuickPickItem & { action?: () => unknown; name?: string };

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

/** Shows the wikis on this computer right away, while the ones from each host load. */
async function chooseWiki({ log, storePath }: StoreContext) {
  const stored = await listWikis(storePath);
  const picker = vscode.window.createQuickPick<Item>();
  const local: Item[] = stored.map(({ name }) => ({
    buttons: [newWindowButton],
    iconPath: new vscode.ThemeIcon("book"),
    label: name,
    name,
  }));
  const names = new Set(stored.map(({ name }) => name.toLowerCase()));
  const sections = new Map<string, Item[]>([
    ["On This Computer", local],
    ["On GitHub", []],
    ["On GitLab", []],
  ]);
  let isClosed = false;
  const show = () => {
    if (isClosed) {
      return;
    }
    const [active] = picker.activeItems;
    picker.items = [...sections].flatMap(([label, items]) =>
      items.length > 0 ? [{ kind: vscode.QuickPickItemKind.Separator, label }, ...items] : [],
    );
    // Lists that load later must not move the selection, unless it is only on a step such as signing in.
    if (active?.name) {
      picker.activeItems = [active];
    }
  };
  // What the user typed while the lists loaded would hide these.
  const getAction = (label: string, icon: string, action: () => unknown, detail?: string): Item => ({
    action,
    alwaysShow: true,
    detail,
    iconPath: new vscode.ThemeIcon(icon),
    label,
  });

  const signIn = (host: Host) => {
    picker.hide();
    return showSignIn(host);
  };

  const loadDomain = async (host: Host, domain: string) => {
    const label = domain === host.domain ? host.label : domain;
    const retry = () => load(() => loadDomain(host, domain));
    const setItems = (items: Item[]) => sections.set(`On ${label}`, items);
    try {
      const repos = (await getWikiRepos(host, domain)).filter(({ name }) => !names.has(name.toLowerCase()));
      setItems(
        repos.length > 0
          ? repos.map(({ description, isPrivate, name }) => ({
              buttons: [newWindowButton],
              detail: description || undefined,
              iconPath: new vscode.ThemeIcon(isPrivate ? "lock" : "repo"),
              label: name,
              name,
            }))
          : [
              getAction(
                `No Other Repositories with a Wiki on ${label}`,
                "refresh",
                retry,
                "Turn on the wiki in a repository's settings, then choose this to look again.",
              ),
            ],
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      log.warn(`Couldn't load the repositories: ${reason}`);
      setItems([
        /\b401\b/.test(reason)
          ? getAction(`Sign In to ${label} Again`, "sign-in", () => signIn(host), "Your session has ended.")
          : getAction(
              `Try ${label} Again`,
              "refresh",
              retry,
              `Couldn't load your repositories from ${label}. Check your connection.`,
            ),
      ]);
    }
    show();
  };
  const loadHost = async (host: Host) => {
    const domains = await getDomains(host, (line) => log.warn(line));
    if (domains.length === 0) {
      sections.set(`On ${host.label}`, [getAction(`Sign In to ${host.label}`, "sign-in", () => signIn(host))]);
      show();
    }
    await Promise.all(domains.map((domain) => loadDomain(host, domain)));
  };
  const load = async (work: () => Promise<unknown>) => {
    picker.busy = true;
    await work();
    picker.busy = false;
  };

  picker.keepScrollPosition = true;
  picker.matchOnDescription = true;
  picker.matchOnDetail = true;
  picker.placeholder = "Choose a repository to edit its wiki";
  picker.title = "Open Wiki";
  show();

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
      } else if (item?.action) {
        await item.action();
      }
    });
    picker.show();
    void load(() => Promise.all([github, gitlab].map(loadHost)));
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
      // A wiki that was here before had pages, so the host not finding it means something else.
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
          useAccount(name, log, (options) =>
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
