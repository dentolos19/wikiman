import * as fs from "node:fs/promises";
import * as path from "node:path";
import { GitError, type GitOptions, runGit } from "./git";
import { comparePages } from "./pages";

const repoNamePattern = /^\w[\w-]*\/(?!\.{1,2}$)[\w.-]+$/;
const remotePattern =
  /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])(.+?)\.wiki(?:\.git)?\/?$/i;

// Wikis can be open for anyone to edit. Hidden files configure editors and extensions, which can run code once the
// workspace is trusted, so they stay in Git but never reach the disk.
const sparsePatterns = ["/*", "!.*", ".gitattributes", ".gitignore", ""].join("\n");

const mergeMessage = "Merged the latest changes from GitHub";

/** Checks a name before it becomes a path or an address. */
export function isRepoName(name: unknown): name is string {
  return typeof name === "string" && repoNamePattern.test(name);
}

export function parseWikiRemote(url: string) {
  const name = remotePattern.exec(url.trim())?.[1];
  return isRepoName(name) ? name : undefined;
}

export function getWikiRemote(name: string) {
  return `https://github.com/${name}.wiki.git`;
}

export function getWikiPage(name: string) {
  return `https://github.com/${name}/wiki`;
}

/** Runs Git in a wiki. The options override the ones that every command shares, such as the log. */
export type RunGit = (args: string[], options?: GitOptions) => Promise<string>;

export type Change = {
  /** Set when a conflict has no text to choose from, so the user has to pick a side. */
  choice?: "deletedHere" | "deletedOnGitHub" | "notText";
  file: string;
  kind: "conflict" | "deleted" | "modified" | "new" | "renamed";
  /** The name before a rename. */
  oldFile?: string;
};

export type WikiStatus = {
  /** Commits that GitHub does not have. */
  ahead: number;
  /** Commits that only GitHub has, as of the last fetch. */
  behind: number;
  branch: string;
  /** What publishing would change on GitHub, whether it is committed or not. */
  changes: Change[];
  files: string[];
  merging: boolean;
};

export async function cloneWiki(directory: string, name: string, options: GitOptions) {
  await runGit(
    ["clone", "--no-checkout", "--no-recurse-submodules", "--progress", "--", getWikiRemote(name), directory],
    options,
  );
  await protectWiki(directory, (args) => runGit(args, { ...options, directory }));
}

/** Keeps symbolic links and hidden files off the disk, then writes the pages. */
async function protectWiki(directory: string, git: RunGit) {
  const sparsePath = path.join(directory, ".git", "info", "sparse-checkout");
  await fs.mkdir(path.dirname(sparsePath), { recursive: true });
  await fs.writeFile(sparsePath, sparsePatterns);
  await git(["config", "core.symlinks", "false"]);
  await git(["config", "core.sparseCheckoutCone", "false"]);
  await git(["config", "core.sparseCheckout", "true"]);
  // Git leaves links that are already there, so remove them for it to write as text.
  for (const entry of split(await git(["ls-files", "-z", "--stage"]))) {
    if (entry.startsWith("120000 ")) {
      await fs.rm(path.join(directory, entry.slice(entry.indexOf("\t") + 1)), { force: true });
    }
  }
  if (await has(git, "HEAD")) {
    await git(["reset", "--quiet", "--hard"]);
  }
}

/** Protects a wiki that an earlier version downloaded, once it has nothing to lose. */
export async function protectOldWiki(directory: string, git: RunGit) {
  const isProtected = await git(["config", "--get", "core.sparseCheckout"]).catch(() => "");
  if (isProtected.trim() !== "true" && (await getStatus(git)).changes.length === 0) {
    await protectWiki(directory, git);
  }
}

/** Makes sure that publishing goes to the wiki that the user opened. */
export async function hasWikiRemote(git: RunGit, name: string) {
  const urls = await git(["config", "--get-regexp", "^remote\\.origin\\.(pushurl|url)$"]).catch(() => "");
  const names = urls
    .trim()
    .split("\n")
    .map((line) => parseWikiRemote(line.slice(line.indexOf(" ") + 1)));
  return names.every((remote) => remote?.toLowerCase() === name.toLowerCase());
}

async function has(git: RunGit, revision: string) {
  return git(["rev-parse", "--verify", "--quiet", `${revision}^{commit}`]).then(
    () => true,
    () => false,
  );
}

const split = (output: string) => output.split("\0").filter(Boolean);

function isHidden(file: string) {
  return file.split("/").some((part) => part.startsWith(".") && part !== ".gitattributes" && part !== ".gitignore");
}

export async function getStatus(git: RunGit): Promise<WikiStatus> {
  const branch = (await git(["symbolic-ref", "--short", "HEAD"])).trim();
  const upstream = `refs/remotes/origin/${branch}`;
  const [hasHead, hasUpstream, merging] = await Promise.all([
    has(git, "HEAD"),
    has(git, upstream),
    has(git, "MERGE_HEAD"),
  ]);

  // Compare with what GitHub has, or during a merge, with what GitHub is about to have.
  let base = hasHead ? "HEAD" : undefined;
  let ahead = 0;
  let behind = 0;
  if (hasHead && hasUpstream) {
    const counts = await git(["rev-list", "--left-right", "--count", `HEAD...${upstream}`]);
    [ahead, behind] = counts.trim().split(/\s+/).map(Number);
    const shared = await git(["merge-base", "HEAD", upstream]).catch(() => "");
    base = merging ? "MERGE_HEAD" : shared.trim() || base;
  }

  const [changed, tracked, untracked, unmerged] = await Promise.all([
    base ? git(["diff", "--name-status", "--find-renames", "-z", base, "--"]) : "",
    git(["ls-files", "-z", "--cached"]),
    git(["ls-files", "-z", "--others", "--exclude-standard"]),
    git(["ls-files", "-z", "--unmerged"]),
  ]);

  const changes = new Map<string, Change>();
  const fields = split(changed);
  while (fields.length > 0) {
    const status = fields.shift() ?? "";
    const file = fields.shift() ?? "";
    if (status.startsWith("R")) {
      const newFile = fields.shift() ?? "";
      changes.set(newFile, { file: newFile, kind: "renamed", oldFile: file });
    } else if (status !== "U") {
      changes.set(file, { file, kind: ({ A: "new", D: "deleted" } as const)[status] ?? "modified" });
    }
  }
  for (const file of split(untracked)) {
    // A deleted page that was written again is an edit.
    changes.set(file, { file, kind: changes.has(file) ? "modified" : "new" });
  }

  const stages = new Map<string, string[]>();
  for (const entry of split(unmerged)) {
    const [details, file] = entry.split("\t");
    stages.set(file, [...(stages.get(file) ?? []), details.split(" ")[2]]);
  }
  for (const [file, sides] of stages) {
    changes.set(file, { file, kind: "conflict" });
    if (!sides.includes("2")) {
      changes.set(file, { choice: "deletedHere", file, kind: "conflict" });
    } else if (!sides.includes("3")) {
      changes.set(file, { choice: "deletedOnGitHub", file, kind: "conflict" });
    }
  }

  const visible = [...changes.values()].filter(({ file }) => !isHidden(file));
  const deleted = new Set(visible.filter(({ kind }) => kind === "deleted").map(({ file }) => file));
  return {
    ahead,
    behind,
    branch,
    changes: visible.sort((a, b) => comparePages(a.file, b.file)),
    files: [...new Set([...split(tracked), ...split(untracked)])]
      .filter((file) => !isHidden(file) && !path.basename(file).startsWith(".") && !deleted.has(file))
      .sort(comparePages),
    merging,
  };
}

/** Finds the conflicts that still need the user, including files that are not text. */
export async function getConflicts(directory: string, { changes }: WikiStatus) {
  const conflicts = await Promise.all(
    changes
      .filter(({ kind }) => kind === "conflict")
      .map(async (change): Promise<Change | undefined> => {
        if (change.choice) {
          return change;
        }
        const content = await fs.readFile(path.join(directory, change.file)).catch(() => Buffer.alloc(0));
        if (content.subarray(0, 8000).includes(0)) {
          return { ...change, choice: "notText" };
        }
        return /^(?:<{7}|>{7}) /m.test(content.toString("utf8")) ? change : undefined;
      }),
  );
  return conflicts.filter((change) => change !== undefined);
}

/** Settles a conflict by keeping one whole side. */
export async function resolveConflict(git: RunGit, { choice, file }: Change, side: "github" | "mine") {
  const deleted = choice === (side === "mine" ? "deletedHere" : "deletedOnGitHub");
  if (deleted) {
    await git(["rm", "--force", "--quiet", "--", file]);
    return;
  }
  await git(["checkout", side === "mine" ? "--ours" : "--theirs", "--", file]);
  await git(["add", "--", file]);
}

export async function cancelMerge(git: RunGit) {
  await git(["merge", "--abort"]);
  await undoCommits(git);
}

/** Turns commits that GitHub does not have back into plain changes, so they can still be edited or discarded. */
async function undoCommits(git: RunGit) {
  const { branch } = await getStatus(git);
  const base = await git(["merge-base", "HEAD", `refs/remotes/origin/${branch}`]).catch(() => "");
  if (base) {
    await git(["reset", "--quiet", "--soft", base.trim()]);
  }
}

/** Stages renames right away, so they show up as one change instead of a new and a deleted page. */
export async function stageRename(git: RunGit, file: string, newFile: string) {
  const tracked = await git(["ls-files", "-z", "--", file]);
  if (tracked) {
    await git(["rm", "--cached", "--force", "--quiet", "--", file]);
    await git(["add", "--", newFile]);
  }
}

/** Returns a page to the version on GitHub. */
export async function discardChange(git: RunGit, { file }: Change) {
  const { branch, merging } = await getStatus(git);
  const base = merging
    ? "MERGE_HEAD"
    : (await git(["merge-base", "HEAD", `refs/remotes/origin/${branch}`]).catch(() => "")).trim();
  await git(["checkout", base || "HEAD", "--", file]);
}

/** Reads a page as GitHub has it. A link in a page can make this address, so only accept a revision of GitHub's. */
export async function showPublished(git: RunGit, revision: string, file: string) {
  // Git would read anything else as an option, such as one that writes a file.
  return revision.startsWith("refs/remotes/origin/") ? git(["show", `${revision}:${file}`]).catch(() => "") : "";
}

/** Brings in what others changed on GitHub, and reports how that went. */
export async function pullChanges(git: RunGit): Promise<"blocked" | "conflict" | "current" | "updated"> {
  await git(["fetch", "--no-recurse-submodules", "origin"]);
  const { ahead, behind, branch, merging } = await getStatus(git);
  if (merging) {
    return "conflict";
  }
  if (behind === 0) {
    return "current";
  }

  const upstream = `refs/remotes/origin/${branch}`;
  try {
    if (!(await git(["merge-base", "HEAD", upstream]).catch(() => ""))) {
      await followNewHistory(git, upstream);
    } else if (ahead === 0) {
      await git(["merge", "--ff-only", upstream]);
    } else {
      // The short name shows up next to the other version in a page with a conflict.
      await git(["merge", "--no-edit", `--message=${mergeMessage}`, `origin/${branch}`]);
    }
  } catch (error) {
    if (error instanceof GitError && error.kind === "blocked") {
      return "blocked";
    }
    if (await has(git, "MERGE_HEAD")) {
      return "conflict";
    }
    throw error;
  }
  return "updated";
}

/** Moves local work on top of a history that someone replaced with a single commit. */
async function followNewHistory(git: RunGit, upstream: string) {
  // The window closed after publishing as a single commit, so GitHub already has exactly these pages.
  if ((await git(["write-tree"])) === (await git(["rev-parse", `${upstream}^{tree}`]))) {
    await git(["reset", "--quiet", "--soft", upstream]);
    return;
  }
  const fork = await git(["merge-base", "--fork-point", upstream, "HEAD"]).catch(() => "");
  if (!fork) {
    throw new GitError("blocked", "The wiki's history was replaced on GitHub.");
  }
  // Commits that GitHub never had become unpublished changes again.
  const head = (await git(["rev-parse", "HEAD"])).trim();
  await git(["reset", "--quiet", "--mixed", fork.trim()]);
  try {
    await git(["reset", "--keep", upstream]);
  } catch (error) {
    await git(["reset", "--quiet", "--mixed", head]);
    throw error;
  }
}

type PublishOptions = {
  directory: string;
  git: RunGit;
  message: string;
  /** Replaces the wiki's history with one commit. */
  squash: boolean;
};

export type PublishResult = "blocked" | "conflict" | "published" | "unchanged";

export async function publishChanges(options: PublishOptions): Promise<PublishResult> {
  const { git } = options;
  // Fetch first, so being offline leaves everything as it was.
  await git(["fetch", "--no-recurse-submodules", "origin"]);
  const { ahead, merging } = await getStatus(git);
  try {
    return await commitAndPush(options);
  } catch (error) {
    // Leave commits that were there before alone.
    if (ahead === 0 && !merging && !(await getStatus(git)).merging) {
      await undoCommits(git);
    }
    throw error;
  }
}

async function commitAndPush({ directory, git, message, squash }: PublishOptions): Promise<PublishResult> {
  for (let attempt = 1; ; attempt++) {
    const status = await getStatus(git);
    if (status.merging) {
      if ((await getConflicts(directory, status)).length > 0) {
        return "conflict";
      }
      await stageChanges(git, status);
      await git(["commit", "--quiet", "--file=-"], { input: mergeMessage });
    } else if (!squash || status.behind > 0) {
      await commitChanges(git, status, message);
    }

    const pulled = await pullChanges(git);
    if (pulled === "blocked" || pulled === "conflict") {
      return pulled;
    }

    const current = await getStatus(git);
    try {
      if (squash) {
        await stageChanges(git, current);
        await pushSquashed(git, current.branch, message);
        return "published";
      }
      // Work that moved on top of a new history is no longer committed.
      await commitChanges(git, current, message);
      const { ahead, branch } = await getStatus(git);
      if (ahead === 0 && (await has(git, `refs/remotes/origin/${branch}`))) {
        return "unchanged";
      }
      await git(["push", "origin", `HEAD:refs/heads/${branch}`]);
      return "published";
    } catch (error) {
      // Someone published in between, so bring in their changes once more.
      if (!(error instanceof GitError && error.kind === "rejected") || attempt === 2) {
        throw error;
      }
    }
  }
}

async function stageChanges(git: RunGit, { changes }: WikiStatus) {
  // Git refuses names it no longer knows, such as the old name of a page whose rename is staged.
  const known = new Set(split(await git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])));
  const files = changes
    .flatMap(({ file, oldFile }) => (oldFile ? [oldFile, file] : [file]))
    .filter((file) => known.has(file));
  if (files.length > 0) {
    await git(["add", "--all", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: files.join("\0") });
  }
}

async function commitChanges(git: RunGit, status: WikiStatus, message: string) {
  await stageChanges(git, status);
  const staged = await git(["diff", "--cached", "--name-only", "HEAD"]).catch(() => "new");
  if (staged) {
    await git(["commit", "--quiet", "--file=-"], { input: message });
  }
}

async function pushSquashed(git: RunGit, branch: string, message: string) {
  const local = `refs/heads/${branch}`;
  const published = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]).catch(() => "");
  const signed = await git(["config", "--type=bool", "--get", "commit.gpgsign"]).catch(() => "");
  // Build the commit without moving HEAD, so a window that closes half-way leaves the wiki as it was.
  const tree = (await git(["write-tree"])).trim();
  const sign = signed.trim() === "true" ? ["-S"] : [];
  const commit = (await git(["commit-tree", ...sign, "-F", "-", tree], { input: message })).trim();
  // Only replace the history that was just fetched, never pages that someone published since.
  await git(["push", `--force-with-lease=${local}:${published.trim()}`, "origin", `${commit}:${local}`]);
  await git(["update-ref", local, commit]);
}
