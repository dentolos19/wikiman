import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { GitError, type GitOptions, runGit } from "./git";
import { comparePages, isPage } from "./pages";

const repoNamePattern = /^\w[\w-]*\/(?!\.{1,2}$)[\w.-]+$/;
const remotePattern =
  /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])(.+?)\.wiki(?:\.git)?\/?$/i;

// Wikis can be open for anyone to edit. Hidden files configure editors and extensions, which can run code once the
// workspace is trusted, so they stay in Git but never reach the disk.
const sparsePatterns = ["/*", "!.*", ".gitattributes", ".gitignore", ""].join("\n");

/** Git knows this tree in every repository. */
const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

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
  /** Commits that only GitHub has, as of the last fetch, or at least one when its history was replaced. */
  behind: number;
  branch: string;
  /** What publishing would change on GitHub, whether it is committed or not. */
  changes: Change[];
  files: string[];
  merging: boolean;
};

/** Whether a download finished. Without an index, Git would take every page for deleted, and publishing would agree. */
export function isWikiDownloaded(directory: string) {
  return existsSync(path.join(directory, ".git", "index"));
}

/** Downloads next to the folder, so a window that closes half-way never leaves a wiki that looks complete. */
export async function cloneWiki(directory: string, name: string, options: GitOptions) {
  const download = path.join(path.dirname(directory), `.download-${randomUUID()}`);
  const git: RunGit = (args, extra) => runGit(args, { ...options, directory: download, ...extra });
  try {
    await runGit(
      ["clone", "--no-checkout", "--no-recurse-submodules", "--progress", "--", getWikiRemote(name), download],
      options,
    );
    await checkNames(git, split(await git(["ls-tree", "-r", "-z", "--name-only", "HEAD"]).catch(() => "")));
    await setProtection(download, git);
    // Without any commits, this still writes an index.
    await git((await has(git, "HEAD")) ? ["reset", "--quiet", "--hard"] : ["read-tree", "--empty"]);

    // Another window can have finished the same download in the meantime.
    if (!isWikiDownloaded(directory)) {
      await fs.rm(path.join(directory, ".git"), { force: true, recursive: true });
      await moveFiles(download, directory);
      // This marks the wiki as downloaded, so it comes last.
      await fs.rename(path.join(download, ".git"), path.join(directory, ".git"));
    }
  } finally {
    await fs.rm(download, { force: true, recursive: true });
  }
}

/** Leaves files that are already there, which become edits. */
async function moveFiles(from: string, to: string) {
  await fs.mkdir(to, { recursive: true });
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    const [source, target] = [from, to].map((folder) => path.join(folder, entry.name));
    if (entry.name === ".git") {
      continue;
    }
    if (!existsSync(target)) {
      await fs.rename(source, target);
    } else if (entry.isDirectory()) {
      await moveFiles(source, target);
    }
  }
}

/** Keeps symbolic links and hidden files off the disk from the next time Git writes files. */
async function setProtection(directory: string, git: RunGit) {
  const sparsePath = path.join(directory, ".git", "info", "sparse-checkout");
  await fs.mkdir(path.dirname(sparsePath), { recursive: true });
  await fs.writeFile(sparsePath, sparsePatterns);
  await git(["config", "core.symlinks", "false"]);
  await git(["config", "core.sparseCheckoutCone", "false"]);
  await git(["config", "core.sparseCheckout", "true"]);
}

/** Protects a wiki that an earlier version downloaded, once it has nothing to lose. */
export async function protectOldWiki(directory: string, git: RunGit) {
  const isProtected = await git(["config", "--get", "core.sparseCheckout"]).catch(() => "");
  if (isProtected.trim() === "true" || (await getStatus(git)).changes.length > 0 || !(await has(git, "HEAD"))) {
    return;
  }
  // Hidden files don't count as changes, so leave the ones that the user edited where they are.
  await git(["reset", "--quiet", "--mixed"]);
  const edited = new Set(split(await git(["diff", "--name-only", "-z"])));
  const links = split(await git(["ls-files", "-z", "--stage"]))
    .filter((entry) => entry.startsWith("120000 "))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1))
    .filter((file) => !edited.has(file));
  await setProtection(directory, git);
  // Git leaves links that are already there, so remove them for it to write as text.
  for (const link of links) {
    await fs.rm(path.join(directory, link), { force: true });
  }
  if (links.length > 0) {
    await git(["checkout", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: links.join("\0") });
  }
  await git(["sparse-checkout", "reapply"]);
}

/** Removes the lock that Git leaves behind when it is stopped half-way, such as when the computer turns off. */
export async function unlockWiki(directory: string) {
  await fs.rm(path.join(directory, ".git", "index.lock"), { force: true });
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

/** Returns names in the form this computer compares them in, since macOS and Windows treat some as the same. */
async function getNameKey(git: RunGit) {
  const settings = await git(["config", "--get-regexp", "^core\\.(ignorecase|precomposeunicode)$"]).catch(() => "");
  const ignoresCase = /^core\.ignorecase true$/m.test(settings);
  const ignoresForm = /^core\.precomposeunicode true$/m.test(settings);
  return (file: string) => {
    const name = ignoresForm ? file.normalize("NFC") : file;
    return ignoresCase ? name.toLowerCase() : name;
  };
}

/** Stops before two pages would overwrite each other on the disk, and then on GitHub. */
async function checkNames(git: RunGit, files: string[]) {
  const getKey = await getNameKey(git);
  const names = new Map<string, string>();
  for (const file of files.filter((file) => !isHidden(file))) {
    const other = names.get(getKey(file));
    if (other) {
      throw new GitError("sameName", `${other} and ${file} have the same name on this computer.`);
    }
    names.set(getKey(file), file);
  }
}

/** Finds the version that local work started from, even when GitHub's history was replaced since. */
async function getFork(git: RunGit, upstream: string) {
  const find = (...args: string[]) =>
    git(["merge-base", ...args]).then(
      (output) => output.trim(),
      () => "",
    );
  const [shared, fork] = await Promise.all([find("HEAD", upstream), find("--fork-point", upstream, "HEAD")]);
  return { fork: fork || shared, isReplaced: fork ? fork !== shared : !shared };
}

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
  let base = hasHead && hasUpstream ? "HEAD" : emptyTree;
  let ahead = 0;
  let behind = 0;
  if (hasHead && hasUpstream) {
    const countCommits = async (range: string) => Number(await git(["rev-list", "--count", range]));
    const { fork, isReplaced } = await getFork(git, upstream);
    [ahead, behind] = await Promise.all([
      countCommits(`${fork || upstream}..HEAD`),
      countCommits(`HEAD..${upstream}`).then((amount) => (isReplaced ? Math.max(amount, 1) : amount)),
    ]);
    base = merging ? "MERGE_HEAD" : fork || base;
  } else if (hasHead) {
    // The first pages of an empty wiki, when the window closed before they reached GitHub.
    ahead = Number(await git(["rev-list", "--count", "HEAD"]));
  }

  const [changed, cached, others, ignored, unmerged, getKey] = await Promise.all([
    git(["diff", "--name-status", "--find-renames", "-z", base, "--"]),
    git(["ls-files", "-z", "--cached"]),
    git(["ls-files", "-z", "--others", "--exclude-standard"]),
    git(["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"]),
    git(["ls-files", "-z", "--unmerged"]),
    getNameKey(git),
  ]);
  const tracked = split(cached);
  const trackedKeys = new Set(tracked.map(getKey));
  // The wiki or the user's own settings can ignore a page's name, which would leave the page out without a word.
  const untracked = [...split(others), ...split(ignored).filter(isPage)].filter(
    // macOS lists accents in another form than some pages were published with.
    (file) => !trackedKeys.has(getKey(file)),
  );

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
  for (const file of untracked) {
    // A deleted page that was written again is an edit.
    changes.set(file, { file, kind: changes.has(file) ? "modified" : "new" });
  }

  const stages = new Map<string, string[]>();
  for (const entry of split(unmerged)) {
    const details = entry.slice(0, entry.indexOf("\t"));
    const file = entry.slice(details.length + 1);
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
    files: [...new Set([...tracked, ...untracked])]
      .filter((file) => !isHidden(file) && !path.basename(file).startsWith(".") && !deleted.has(file))
      .sort(comparePages),
    merging,
  };
}

const junkFiles = new Set([".ds_store", "desktop.ini", "thumbs.db"]);

/** Whether a wiki holds work that is no change to its pages: hidden or ignored files, and commits on other branches. */
export async function hasOtherWork(git: RunGit) {
  const { ahead, changes } = await getStatus(git);
  const known = new Set(changes.flatMap(({ file, oldFile }) => [file, oldFile]));
  const files = await Promise.all([
    git(["diff", "--name-only", "--no-renames", "-z", (await has(git, "HEAD")) ? "HEAD" : emptyTree, "--"]),
    git(["ls-files", "-z", "--others"]),
  ]);
  const commits = Number(
    await git(["rev-list", "--count", "--branches", "--glob=refs/stas[h]", "--not", "--remotes=origin"]),
  );
  return (
    commits > ahead ||
    files.flatMap(split).some((file) => !known.has(file) && !junkFiles.has(path.basename(file).toLowerCase()))
  );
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

/** Settles the old name of a page that both sides renamed. Neither has it anymore, so there is nothing to ask. */
async function settleRenames(git: RunGit) {
  const stages = split(await git(["ls-files", "-z", "--unmerged"])).map((entry) => ({
    file: entry.slice(entry.indexOf("\t") + 1),
    side: entry.split("\t")[0].split(" ")[2],
  }));
  const kept = new Set(stages.filter(({ side }) => side !== "1").map(({ file }) => file));
  for (const { file } of stages.filter(({ file }) => !kept.has(file))) {
    await git(["rm", "--cached", "--quiet", "--", file]);
  }
}

/** Turns commits that GitHub does not have back into plain changes, so they can still be edited or discarded. */
async function undoCommits(git: RunGit, head = "") {
  const { branch } = await getStatus(git);
  const upstream = `refs/remotes/origin/${branch}`;
  const hasUpstream = await has(git, upstream);
  const base = (hasUpstream && (await getFork(git, upstream)).fork) || head;
  if (base) {
    await git(["reset", "--quiet", "--soft", base]);
  } else if (!hasUpstream && (await has(git, "HEAD"))) {
    // The wiki was empty, so go back to having no commits.
    await git(["update-ref", "-d", "HEAD"]);
  }
}

/** Stages renames right away, so they show up as one change instead of a new and a deleted page. */
export async function stageRename(git: RunGit, file: string, newFile: string) {
  // Canceling a merge deletes pages that were staged during it.
  if (await has(git, "MERGE_HEAD")) {
    return;
  }
  const tracked = await git(["ls-files", "-z", "--", file]);
  if (tracked) {
    await git(["rm", "--cached", "--force", "--quiet", "--", file]);
    await git(["add", "--force", "--", newFile]);
  }
}

/** Returns a page to the version on GitHub. */
export async function discardChange(git: RunGit, { file }: Change) {
  const { branch, merging } = await getStatus(git);
  const base = merging ? "MERGE_HEAD" : (await getFork(git, `refs/remotes/origin/${branch}`)).fork || "HEAD";
  await git(["checkout", base, "--", file]);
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
    await settleRenames(git);
    return "conflict";
  }
  if (behind === 0) {
    await checkNames(git, split(await git(["ls-files", "-z", "--cached"])));
    return "current";
  }

  const upstream = `refs/remotes/origin/${branch}`;
  const { fork, isReplaced } = await getFork(git, upstream);
  // The window closed after publishing as a single commit, so GitHub already has exactly these pages.
  if (isReplaced && (await git(["write-tree"])) === (await git(["rev-parse", `${upstream}^{tree}`]))) {
    await git(["reset", "--quiet", "--soft", upstream]);
    return "updated";
  }
  if (await wouldOverwrite(git, fork || "HEAD", upstream, isReplaced)) {
    return "blocked";
  }
  try {
    if (isReplaced) {
      await followNewHistory(git, upstream, fork);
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
      await settleRenames(git);
      return "conflict";
    }
    throw error;
  }
  return "updated";
}

/** Finds new files that Git would replace without asking: ignored ones, and all of them after the history changed. */
async function wouldOverwrite(git: RunGit, base: string, upstream: string, isReplaced: boolean) {
  const list = async (...args: string[]) => split(await git(args));
  const [before, after, added, removed, untracked, getKey] = await Promise.all([
    list("ls-tree", "-r", "-z", "--name-only", base),
    list("ls-tree", "-r", "-z", "--name-only", upstream),
    list("diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", base, "HEAD"),
    list("diff", "--name-only", "--no-renames", "--diff-filter=D", "-z", base, "HEAD"),
    list("ls-files", "-z", "--others"),
    getNameKey(git),
  ]);
  const gone = new Set(removed);
  await checkNames(git, [...new Set([...after.filter((file) => !gone.has(file)), ...added])]);

  const known = new Set(before.map(getKey));
  const incoming = new Set(after.filter((file) => !isHidden(file) && !known.has(getKey(file))).map(getKey));
  const staged = isReplaced ? await list("ls-files", "-z", "--cached") : [];
  return [...untracked, ...staged].some((file) => incoming.has(getKey(file)));
}

/** Moves local work on top of a history that someone replaced, such as with a single commit. */
async function followNewHistory(git: RunGit, upstream: string, fork: string) {
  const head = (await git(["rev-parse", "HEAD"])).trim();
  if (!fork) {
    throw new GitError("blocked", "The wiki's history was replaced on GitHub.");
  }
  // Pages from before may be nowhere else anymore, so keep Git from cleaning them up.
  await git(["update-ref", `refs/wikiman/${head}`, head]);
  // Commits that GitHub never had become unpublished changes again.
  await git(["reset", "--quiet", "--mixed", fork]);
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
  const { directory, git } = options;
  if (!isWikiDownloaded(directory)) {
    throw new Error("error: The wiki isn't completely downloaded.");
  }
  // Fetch first, so being offline leaves everything as it was.
  await git(["fetch", "--no-recurse-submodules", "origin"]);
  const { ahead, merging } = await getStatus(git);
  const head = (await git(["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "")).trim();
  const undo = async () => {
    // Leave commits that were there before alone.
    if (ahead === 0 && !merging && !(await getStatus(git)).merging) {
      await undoCommits(git, head);
    }
  };
  try {
    const result = await commitAndPush(options);
    if (result === "blocked") {
      await undo();
    }
    return result;
  } catch (error) {
    await undo();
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
      // Another window can move HEAD, and pushing that would report a publish that never happened.
      const commit = (await git(["rev-parse", "HEAD"])).trim();
      const { ahead, branch } = await getStatus(git);
      if (ahead === 0 && (await has(git, `refs/remotes/origin/${branch}`))) {
        return "unchanged";
      }
      await git(["push", "origin", `${commit}:refs/heads/${branch}`]);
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
  const known = new Set(split(await git(["ls-files", "-z", "--cached", "--others"])));
  const files = changes
    .flatMap(({ file, oldFile }) => (oldFile ? [oldFile, file] : [file]))
    .filter((file) => known.has(file));
  if (files.length > 0) {
    await git(["add", "--all", "--force", "--pathspec-from-file=-", "--pathspec-file-nul"], {
      input: files.join("\0"),
    });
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
