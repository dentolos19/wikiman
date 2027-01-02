import * as path from "node:path";
import * as vscode from "vscode";
import { getCredentials, getIdentity } from "./accounts";
import { GitError, type GitOptions, runGit } from "./git";
import { getDomain, getHost } from "./hosts";
import {
  type Change,
  getConflicts,
  getStatus,
  hasWikiRemote,
  isWikiDownloaded,
  protectOldWiki,
  pullChanges,
  type RunGit,
  type WikiStatus,
} from "./wiki";

/** Finds Git the way VS Code does, so its `git.path` setting applies. */
export async function getGitPath() {
  try {
    const extension = vscode.extensions.getExtension("vscode.git");
    if (extension) {
      const { getAPI } = extension.isActive ? extension.exports : await extension.activate();
      return getAPI(1).git.path as string;
    }
  } catch {
    // The user can turn Git support off.
  }
  // Restricted Mode has no Git extension, so ignore what the workspace says and read the user's setting.
  const setting = vscode.workspace.getConfiguration("git").inspect<string | string[]>("path")?.globalValue;
  return [setting].flat().find(Boolean) ?? "git";
}

/** Runs work that reaches a wiki's host with the user's account there, or with their own Git setup if that is refused. */
export async function useAccount<T>(
  name: string,
  log: vscode.LogOutputChannel,
  work: (options: GitOptions) => Promise<T>,
) {
  const credentials = await getCredentials(getHost(name), getDomain(name));
  const options: GitOptions = { log: (line) => log.info(line), path: await getGitPath() };
  const email = await runGit(["config", "--get", "user.email"], options).catch(() => "");
  if (credentials && !email.trim()) {
    options.identity = await getIdentity(name).catch(() => undefined);
  }
  try {
    return await work({ ...options, credentials });
  } catch (error) {
    if (!credentials || !(error instanceof GitError) || error.kind !== "auth") {
      throw error;
    }
    return work(options).catch(() => Promise.reject(error));
  }
}

/** The wiki that is open in this window. */
export class OpenWiki implements vscode.Disposable {
  /** Conflicts that still need a decision. */
  conflicts: Change[] = [];
  /** Git can't read the wiki, such as after it was changed outside of Wikiman. */
  hasFailed = false;
  isOffline = false;
  /** What is going on, such as `Publishing`. Empty when nothing is. */
  progress = "";
  status?: WikiStatus;

  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly disposables: vscode.Disposable[] = [this.changed];
  private refreshing?: Promise<void>;
  private timer?: NodeJS.Timeout;

  constructor(
    readonly name: string,
    readonly directory: string,
    private readonly log: vscode.LogOutputChannel,
  ) {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(directory, "**/*"));
    const refreshSoon = (uri?: vscode.Uri) => {
      if (uri && path.relative(directory, uri.fsPath).split(path.sep)[0] === ".git") {
        return;
      }
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.refresh(), 200);
    };
    this.disposables.push(
      watcher,
      watcher.onDidChange(refreshSoon),
      watcher.onDidCreate(refreshSoon),
      watcher.onDidDelete(refreshSoon),
      // Git may have been used outside of the wiki's views.
      vscode.window.onDidChangeWindowState(({ focused }) => focused && refreshSoon()),
    );
  }

  get isBusy() {
    return this.progress !== "";
  }

  get isDownloaded() {
    return isWikiDownloaded(this.directory);
  }

  /** How many changes publishing would send, or at least one when only commits are left. */
  get pending() {
    return this.status?.changes.length || (this.status?.ahead ? 1 : 0);
  }

  getUri(file: string) {
    return vscode.Uri.file(path.join(this.directory, file));
  }

  has(uri: vscode.Uri) {
    const file = path.relative(this.directory, uri.fsPath);
    return uri.scheme === "file" && !file.startsWith("..") && !path.isAbsolute(file);
  }

  /** Runs Git for local work, which needs no account. */
  readonly git: RunGit = async (args, options) =>
    runGit(args, {
      directory: this.directory,
      log: (line) => this.log.info(line),
      path: await getGitPath(),
      ...options,
    });

  async refresh() {
    // Changes during a refresh need another one, so wait for it instead of joining it.
    await this.refreshing;
    this.refreshing ??= this.update().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async update() {
    try {
      this.status = this.isDownloaded ? await getStatus(this.git) : undefined;
      this.hasFailed = false;
      this.conflicts = this.status?.merging ? await getConflicts(this.directory, this.status) : [];
    } catch (error) {
      this.hasFailed = true;
      this.status = undefined;
      this.log.error(error instanceof Error ? error : String(error));
    }
    this.changed.fire();
  }

  /** Runs one action at a time, shows its progress in the view, and refreshes afterwards. */
  async run<T>(progress: string, work: () => Promise<T>): Promise<T | undefined> {
    if (this.isBusy) {
      return;
    }
    this.progress = progress;
    this.changed.fire();
    try {
      return await vscode.window.withProgress({ location: { viewId: "wikiman.pages" } }, work);
    } finally {
      this.progress = "";
      await this.refresh();
    }
  }

  /** Runs work that reaches the host, after checking that it goes to the right wiki. */
  async reach<T>(work: (git: RunGit) => Promise<T>) {
    if (!(await hasWikiRemote(this.git, this.name))) {
      throw new GitError("unknown", `error: The Git remote "origin" isn't the wiki of ${this.name}.`);
    }
    try {
      const result = await useAccount(this.name, this.log, (options) =>
        work((args, extra) => runGit(args, { directory: this.directory, ...options, ...extra })),
      );
      this.isOffline = false;
      return result;
    } catch (error) {
      this.isOffline = error instanceof GitError && error.kind === "offline";
      throw error;
    }
  }

  download<T>(work: (options: GitOptions) => Promise<T>) {
    return useAccount(this.name, this.log, work);
  }

  /** Brings in newer pages when the wiki opens. Problems only show up in the view. */
  async start() {
    await this.refresh();
    if (!this.isDownloaded) {
      return;
    }
    await this.run("Getting Changes", async () => {
      try {
        await protectOldWiki(this.directory, this.git);
        if (vscode.workspace.getConfiguration("wikiman").get("getChangesOnOpen", true)) {
          await this.reach(pullChanges);
        }
      } catch (error) {
        this.log.warn(error instanceof Error ? error.message : String(error));
      }
    });
  }

  dispose() {
    clearTimeout(this.timer);
    vscode.Disposable.from(...this.disposables).dispose();
  }
}
