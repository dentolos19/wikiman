import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { GitError, runGit } from "../src/git";
import {
  cancelMerge,
  cloneWiki,
  discardChange,
  getConflicts,
  getStatus,
  hasOtherWork,
  hasWikiRemote,
  isWikiDownloaded,
  protectOldWiki,
  publishChanges,
  pullChanges,
  type RunGit,
  resolveConflict,
  showPublished,
  stageRename,
  unlockWiki,
} from "../src/wiki";

const name = "user/repo";

// Each test runs Git many times.
setDefaultTimeout(60_000);

let root: string;
let remote: string;
let wiki: string;
let other: string;
let git: RunGit;

function run(directory: string, ...args: string[]) {
  return execFileSync("git", args, { cwd: directory, encoding: "utf8", stdio: "pipe" });
}

const write = (file: string, content: string, directory = wiki) => {
  fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
  fs.writeFileSync(path.join(directory, file), content);
};
const read = (file: string) => fs.readFileSync(path.join(wiki, file), "utf8");
const publish = (message: string, squash = false) => publishChanges({ directory: wiki, git, message, squash });
const published = () => run(remote, "log", "--format=%s", "master").trim().split("\n");
const changes = async () => (await getStatus(git)).changes.map(({ file, kind }) => `${kind} ${file}`);

/** Publishes from another computer. */
function publishElsewhere(files: Record<string, string | null>, message = "Theirs") {
  run(other, "pull", "--quiet");
  for (const [file, content] of Object.entries(files)) {
    if (content === null) {
      fs.rmSync(path.join(other, file));
    } else {
      write(file, content, other);
    }
  }
  run(other, "add", ".");
  run(other, "commit", "--quiet", `--message=${message}`);
  run(other, "push", "--quiet");
}

/** Publishes a page whose name this computer can't tell apart from another one. */
function publishTwin(file: string, content = "twin") {
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: other, encoding: "utf8", input: content });
  run(
    other,
    "-c",
    "core.ignorecase=false",
    "-c",
    "core.precomposeunicode=false",
    "update-index",
    "--add",
    "--cacheinfo",
    `100644,${blob.trim()},${file}`,
  );
  run(other, "commit", "--quiet", "--message=Twin");
  run(other, "push", "--quiet");
}

/** Replaces the history on GitHub with one commit of the files in `other`. */
function replaceHistory() {
  run(other, "checkout", "--quiet", "--orphan", "single");
  run(other, "add", ".");
  run(other, "commit", "--quiet", "--message=Single");
  run(other, "push", "--quiet", "--force", "origin", "single:master");
}

/** Refuses every push, the way GitHub does for a protected wiki. */
function refusePushes(repository = remote) {
  const hook = path.join(repository, "hooks/pre-receive");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  return () => fs.rmSync(hook);
}

beforeEach(async () => {
  // The space matches the global storage path on macOS.
  root = fs.mkdtempSync(path.join(os.tmpdir(), "wikiman test-"));
  remote = path.join(root, "remotes/user/repo.wiki.git");
  wiki = path.join(root, "wiki");
  other = path.join(root, "other");
  const config = path.join(root, "gitconfig");
  fs.writeFileSync(
    config,
    `[user]\nname = Test\nemail = test@example.com\n[url "file://${root}/remotes/"]\ninsteadOf = https://github.com/\n`,
  );
  process.env.GIT_CONFIG_GLOBAL = config;
  process.env.GIT_CONFIG_NOSYSTEM = "1";

  run(root, "init", "--quiet", "--bare", "--initial-branch=master", remote);
  run(root, "clone", "--quiet", remote, other);
  write("Home.md", "one\ntwo\nthree\n", other);
  write("Setup.md", "setup\n", other);
  run(other, "add", ".");
  run(other, "commit", "--quiet", "--message=First");
  run(other, "push", "--quiet", "origin", "master");

  git = (args, options) => runGit(args, { directory: wiki, ...options });
  await cloneWiki(wiki, name, {});
});

afterEach(() => {
  delete process.env.GIT_CONFIG_GLOBAL;
  delete process.env.GIT_CONFIG_NOSYSTEM;
  fs.rmSync(root, { force: true, recursive: true });
});

test("publishes a whole day of work, with a conflict in the middle", async () => {
  write("Home.md", "one\nmine\nthree\n");
  write("Guide.md", "guide");
  fs.renameSync(path.join(wiki, "Setup.md"), path.join(wiki, "Installing.md"));
  await stageRename(git, "Setup.md", "Installing.md");
  expect(await publish("Morning")).toBe("published");

  publishElsewhere({ "Guide.md": null, "Home.md": "one\ntheirs\nthree\n", "Team.md": "team" });
  write("Home.md", "one\nours\nthree\n");
  fs.rmSync(path.join(wiki, "Installing.md"));
  expect(await publish("Afternoon")).toBe("conflict");
  write("Home.md", "one\nours and theirs\nthree\n");
  expect(await publish("Afternoon")).toBe("published");

  const files = run(remote, "ls-tree", "-r", "--name-only", "master").trim().split("\n");
  expect(files).toEqual(["Home.md", "Team.md"]);
  expect(run(remote, "show", "master:Home.md")).toBe("one\nours and theirs\nthree\n");
  expect(fs.readdirSync(wiki).sort()).toEqual([".git", ...files]);
  expect(await getStatus(git)).toMatchObject({ ahead: 0, behind: 0, changes: [], merging: false });
  run(remote, "fsck", "--strict");
});

describe("downloading", () => {
  test("never takes an unfinished download for deleted pages", async () => {
    fs.rmSync(wiki, { recursive: true });
    run(root, "clone", "--quiet", "--no-checkout", "https://github.com/user/repo.wiki.git", wiki);
    write("Home.md", "written meanwhile");
    expect(isWikiDownloaded(wiki)).toBe(false);
    await expect(publish("Everything deleted")).rejects.toThrow();
    expect(published()).toEqual(["First"]);

    await cloneWiki(wiki, name, {});
    expect(await changes()).toEqual(["modified Home.md"]);
    expect(read("Home.md")).toBe("written meanwhile");
    expect(read("Setup.md")).toBe("setup\n");
  });

  test("leaves nothing behind when it fails", async () => {
    const directory = path.join(root, "store/wiki");
    await expect(cloneWiki(directory, "user/missing", {})).rejects.toMatchObject({ kind: "notFound" });
    expect(fs.existsSync(directory)).toBe(false);
    expect(fs.readdirSync(root).filter((file) => file.startsWith(".download"))).toEqual([]);
  });

  test("starts an empty wiki, and keeps its pages when GitHub refuses them", async () => {
    const empty = path.join(root, "remotes/user/empty.wiki.git");
    run(root, "init", "--quiet", "--bare", "--initial-branch=master", empty);
    fs.rmSync(wiki, { recursive: true });
    await cloneWiki(wiki, "user/empty", {});
    expect(isWikiDownloaded(wiki)).toBe(true);

    write("Home.md", "first");
    const allow = refusePushes(empty);
    await expect(publish("First")).rejects.toMatchObject({ kind: "rejected" });
    expect(await changes()).toEqual(["new Home.md"]);

    // The window closed between the commit and the push.
    run(wiki, "add", ".");
    run(wiki, "commit", "--quiet", "--message=First");
    expect(await getStatus(git)).toMatchObject({ ahead: 1, changes: [{ file: "Home.md", kind: "new" }] });
    allow();
    expect(await publish("Unused")).toBe("published");
    expect(run(empty, "show", "master:Home.md")).toBe("first");
  });
});

describe("publishing", () => {
  test("adds a commit with the message as typed", async () => {
    const message = 'Used `touch pwned` and $(touch pwned) in "${file}"\n\n# Not a comment';
    write("Home.md", "changed");
    expect(await publish(message)).toBe("published");
    expect(run(remote, "log", "-1", "--format=%B", "master").trim()).toBe(message);
    expect(fs.readdirSync(wiki).sort()).toEqual([".git", "Home.md", "Setup.md"]);
  });

  test("reports when there is nothing to publish", async () => {
    expect(await publish("Unused")).toBe("unchanged");
    expect(published()).toEqual(["First"]);
  });

  test("pushes earlier commits when there is nothing new to commit", async () => {
    write("Home.md", "changed");
    run(wiki, "commit", "--quiet", "--all", "--message=Second");
    expect(await publish("Unused")).toBe("published");
    expect(published()).toEqual(["Second", "First"]);
  });

  test("includes new, renamed, and deleted pages with unusual names", async () => {
    write(":(top) *.md", "new");
    fs.renameSync(path.join(wiki, "Setup.md"), path.join(wiki, "Über-Setup.md"));
    await stageRename(git, "Setup.md", "Über-Setup.md");
    fs.rmSync(path.join(wiki, "Home.md"));
    expect(await changes()).toEqual(["deleted Home.md", "new :(top) *.md", "renamed Über-Setup.md"]);
    await publish("Second");
    expect(run(remote, "ls-tree", "-z", "--name-only", "master").split("\0").filter(Boolean)).toEqual([
      ":(top) *.md",
      "Über-Setup.md",
    ]);
  });

  test("keeps a rename that only changes the case", async () => {
    fs.renameSync(path.join(wiki, "Setup.md"), path.join(wiki, "SETUP.md"));
    await stageRename(git, "Setup.md", "SETUP.md");
    await publish("Second");
    expect(run(remote, "ls-tree", "--name-only", "master").trim().split("\n")).toEqual(["Home.md", "SETUP.md"]);
  });

  test("combines edits with what others published", async () => {
    publishElsewhere({ "Setup.md": "theirs" });
    write("Home.md", "mine");
    expect(await publish("Mine")).toBe("published");
    expect(published()).toContain("Theirs");
    expect(run(remote, "show", "master:Setup.md")).toBe("theirs");
    expect(run(remote, "show", "master:Home.md")).toBe("mine");
  });

  test("keeps every edit when the window closes at any step", async () => {
    const steps = ["fetch", "add", "commit", "merge", "push"];
    for (const [index, step] of steps.entries()) {
      publishElsewhere({ "Setup.md": `theirs ${index}` });
      write("Home.md", `mine ${index}`);
      write(`New-${index}.md`, "new");
      for (const isDone of [false, true]) {
        let isClosed = false;
        const closing: RunGit = async (args, options) => {
          if (!isClosed && args[0] === step) {
            isClosed = true;
            await (isDone && git(args, options).catch(() => {}));
          }
          return isClosed ? Promise.reject(new Error("The window closed")) : git(args, options);
        };
        await publishChanges({ directory: wiki, git: closing, message: "Mine", squash: false }).catch(() => {});
        expect(read("Home.md")).toBe(`mine ${index}`);
        expect(read(`New-${index}.md`)).toBe("new");
      }
      await publish("Again");
      expect(run(remote, "show", "master:Home.md")).toBe(`mine ${index}`);
      expect(run(remote, "show", `master:New-${index}.md`)).toBe("new");
      expect(run(remote, "show", "master:Setup.md")).toBe(`theirs ${index}`);
      expect(await getStatus(git)).toMatchObject({ ahead: 0, behind: 0, changes: [] });
    }
  });

  test("never reports a publish that another window undid", async () => {
    write("Home.md", "mine");
    let commits = 0;
    const interrupted: RunGit = async (args, options) => {
      const output = await git(args, options);
      // Another window goes back to plain changes right before this one pushes.
      if (args[0] === "rev-parse" && args[1] === "HEAD" && ++commits === 1) {
        await git(["reset", "--quiet", "--soft", "refs/remotes/origin/master"]);
      }
      return output;
    };
    const result = await publishChanges({ directory: wiki, git: interrupted, message: "Mine", squash: false });
    expect(result === "published").toBe(run(remote, "show", "master:Home.md") === "mine");
    expect(read("Home.md")).toBe("mine");
  });

  test("explains a lock that an interrupted Git left behind, and removes it", async () => {
    write("Home.md", "mine");
    write(".git/index.lock", "");
    await expect(publish("Mine")).rejects.toMatchObject({ kind: "locked" });
    expect(await changes()).toEqual(["modified Home.md"]);
    await unlockWiki(wiki);
    expect(await publish("Mine")).toBe("published");
  });

  test("includes pages that the wiki or the user's settings ignore", async () => {
    publishElsewhere({ ".gitignore": "Draft*\n*.log\n" });
    await pullChanges(git);
    write("Draft.md", "only here");
    write("debug.log", "ignored");
    expect(await changes()).toEqual(["new Draft.md"]);
    expect(await hasOtherWork(git)).toBe(true);
    await publish("Mine");
    expect(run(remote, "show", "master:Draft.md")).toBe("only here");
    expect(run(remote, "ls-tree", "--name-only", "master")).not.toContain("debug.log");
  });

  test("leaves everything as it was when GitHub is out of reach", async () => {
    fs.renameSync(remote, `${remote}-gone`);
    write("Home.md", "mine");
    await expect(publish("Mine")).rejects.toThrow(GitError);
    expect(await changes()).toEqual(["modified Home.md"]);
    expect(run(wiki, "log", "--format=%s").trim()).toBe("First");
  });
});

test("turns commits back into changes when GitHub refuses them", async () => {
  publishElsewhere({ "Setup.md": "theirs" });
  refusePushes();
  write("Home.md", "mine");
  await expect(publish("Mine")).rejects.toMatchObject({ kind: "rejected" });
  expect(await changes()).toEqual(["modified Home.md"]);
  expect(await getStatus(git)).toMatchObject({ ahead: 0, behind: 0 });
  expect(read("Setup.md")).toBe("theirs");
});

describe("publishing as a single commit", () => {
  const log = () => run(wiki, "log", "--format=%s", "master").trim().split("\n");

  test("replaces the history", async () => {
    write("Home.md", "second");
    await publish("Squashed", true);
    expect(published()).toEqual(["Squashed"]);
    expect(run(remote, "show", "master:Home.md")).toBe("second");

    write("Home.md", "third");
    await publish("Squashed again", true);
    expect(published()).toEqual(["Squashed again"]);
    expect(log()).toEqual(["Squashed again"]);
    expect(run(wiki, "branch", "--format=%(refname:short)").trim()).toBe("master");
  });

  test("keeps pages that others published", async () => {
    publishElsewhere({ "New.md": "theirs" });
    write("Home.md", "mine");
    await publish("Squashed", true);
    expect(published()).toEqual(["Squashed"]);
    expect(run(remote, "show", "master:New.md")).toBe("theirs");
  });

  test("keeps the history and changes when it fails", async () => {
    const hook = path.join(wiki, ".git/hooks/pre-push");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    write("Home.md", "second");
    await expect(publish("Squashed", true)).rejects.toThrow();
    expect(log()).toEqual(["First"]);
    expect(await changes()).toEqual(["modified Home.md"]);

    fs.rmSync(hook);
    await publish("Second");
    expect(published()).toEqual(["Second", "First"]);
  });

  test("leaves the wiki usable when the window closes before it finishes", async () => {
    write("Home.md", "changed");
    let closed = false;
    const closing: RunGit = (args, options) => {
      closed ||= args[0] === "push";
      return closed ? Promise.reject(new Error("The window closed")) : git(args, options);
    };
    await expect(
      publishChanges({ directory: wiki, git: closing, message: "Squashed", squash: true }),
    ).rejects.toThrow();
    expect(run(wiki, "symbolic-ref", "--short", "HEAD").trim()).toBe("master");
    expect(await changes()).toEqual(["modified Home.md"]);
    expect(await publish("Second")).toBe("published");
    expect(run(remote, "show", "master:Home.md")).toBe("changed");
  });

  test("catches up when the window closes right after the push", async () => {
    write("Home.md", "changed");
    const closing: RunGit = (args, options) =>
      args[0] === "update-ref" ? Promise.reject(new Error("The window closed")) : git(args, options);
    await expect(
      publishChanges({ directory: wiki, git: closing, message: "Squashed", squash: true }),
    ).rejects.toThrow();
    expect(await pullChanges(git)).toBe("updated");
    expect(await changes()).toEqual([]);
    expect(published()).toEqual(["Squashed"]);
  });

  test("lets other computers follow the new history with their edits", async () => {
    write("Setup.md", "theirs", other);
    replaceHistory();

    write("Home.md", "mine");
    expect(await publish("Mine")).toBe("published");
    expect(published()).toEqual(["Mine", "Single"]);
    expect(read("Setup.md")).toBe("theirs");
  });

  test("stops when the new history changed the same page, and continues once the user discards theirs", async () => {
    write("Home.md", "theirs", other);
    replaceHistory();
    write("Home.md", "mine");
    expect(await publish("Mine")).toBe("blocked");
    expect(read("Home.md")).toBe("mine");
    expect(published()).toEqual(["Single"]);

    expect(await getStatus(git)).toMatchObject({ ahead: 0, behind: 1, changes: [{ file: "Home.md" }] });
    await discardChange(git, (await getStatus(git)).changes[0]);
    expect(await pullChanges(git)).toBe("updated");
    expect(read("Home.md")).toBe("theirs");
  });

  test("never overwrites a new page with one from the new history", async () => {
    write("New.md", "theirs", other);
    replaceHistory();
    write("New.md", "mine");
    expect(await pullChanges(git)).toBe("blocked");
    expect(await publish("Mine")).toBe("blocked");
    expect(read("New.md")).toBe("mine");
  });

  test("doesn't bring back pages that a forced push removed, but keeps them in Git", async () => {
    publishElsewhere({ "Secret.md": "password" });
    await pullChanges(git);
    run(other, "reset", "--quiet", "--hard", "HEAD~1");
    run(other, "push", "--quiet", "--force");

    write("Home.md", "mine");
    expect(await publish("Mine")).toBe("published");
    expect(run(remote, "ls-tree", "--name-only", "master").trim().split("\n")).toEqual(["Home.md", "Setup.md"]);
    const kept = run(wiki, "for-each-ref", "--format=%(refname)", "refs/wikiman").trim();
    expect(run(wiki, "show", `${kept}:Secret.md`)).toBe("password");
  });
});

describe("conflicts", () => {
  test("waits for the user to choose, then publishes", async () => {
    publishElsewhere({ "Home.md": "one\ntheirs\nthree\n" });
    write("Home.md", "one\nmine\nthree\n");
    expect(await publish("Mine")).toBe("conflict");
    expect(await changes()).toEqual(["conflict Home.md"]);
    expect(await publish("Mine")).toBe("conflict");
    expect(published()).toEqual(["Theirs", "First"]);

    write("Home.md", "one\nboth\nthree\n");
    expect(await getConflicts(wiki, await getStatus(git))).toEqual([]);
    expect(await publish("Unused")).toBe("published");
    expect(run(remote, "show", "master:Home.md")).toBe("one\nboth\nthree\n");
    expect(published()).not.toContain("Unused");
  });

  test("goes back to the user's version when cancelled", async () => {
    publishElsewhere({ "Home.md": "theirs" });
    write("Home.md", "mine");
    await publish("Mine");
    await cancelMerge(git);
    expect(read("Home.md")).toBe("mine");
    expect(await changes()).toEqual(["modified Home.md"]);

    // Nothing stays behind that would get in the way of GitHub's version.
    await discardChange(git, (await getStatus(git)).changes[0]);
    expect(await getStatus(git)).toMatchObject({ ahead: 0, behind: 1, changes: [] });
    expect(await pullChanges(git)).toBe("updated");
    expect(read("Home.md")).toBe("theirs");
  });

  test("keeps pages that were renamed or created during a merge when it is cancelled", async () => {
    publishElsewhere({ "Home.md": "theirs" });
    write("Home.md", "mine");
    await publish("Mine");
    write("Setup.md", "edited");
    fs.renameSync(path.join(wiki, "Setup.md"), path.join(wiki, "Installing.md"));
    await stageRename(git, "Setup.md", "Installing.md");
    await cancelMerge(git);
    expect(read("Installing.md")).toBe("edited");
  });

  test("only asks about the new names when both sides renamed a page", async () => {
    run(other, "mv", "Setup.md", "Theirs.md");
    publishElsewhere({});
    fs.renameSync(path.join(wiki, "Setup.md"), path.join(wiki, "Mine.md"));
    await stageRename(git, "Setup.md", "Mine.md");
    expect(await publish("Mine")).toBe("conflict");
    const conflicts = await getConflicts(wiki, await getStatus(git));
    expect(conflicts.map(({ file }) => file)).toEqual(["Mine.md", "Theirs.md"]);
    await resolveConflict(git, conflicts[0], "mine");
    await resolveConflict(git, conflicts[1], "github");
    expect(await publish("Mine")).toBe("published");
    expect(run(remote, "ls-tree", "--name-only", "master").trim().split("\n")).toEqual([
      "Home.md",
      "Mine.md",
      "Theirs.md",
    ]);
  });

  test("asks which side to keep when a page was deleted or is not text", async () => {
    write("map.png", "\0one", other);
    publishElsewhere({});
    await pullChanges(git);
    publishElsewhere({ "Home.md": null, "map.png": "\0theirs" });
    write("Home.md", "mine");
    write("map.png", "\0mine");
    expect(await publish("Mine")).toBe("conflict");

    const conflicts = await getConflicts(wiki, await getStatus(git));
    expect(conflicts.map(({ choice, file }) => `${choice} ${file}`)).toEqual([
      "deletedOnGitHub Home.md",
      "notText map.png",
    ]);
    await resolveConflict(git, conflicts[0], "github");
    await resolveConflict(git, conflicts[1], "mine");
    expect(await publish("Mine")).toBe("published");
    expect(run(remote, "ls-tree", "--name-only", "master").trim().split("\n")).toEqual(["Setup.md", "map.png"]);
    expect(run(remote, "show", "master:map.png")).toBe("\0mine");
  });
});

describe("getting changes", () => {
  test("updates pages and keeps edits to others", async () => {
    expect(await pullChanges(git)).toBe("current");
    publishElsewhere({ "Setup.md": "theirs" });
    write("Home.md", "mine");
    expect(await pullChanges(git)).toBe("updated");
    expect(read("Setup.md")).toBe("theirs");
    expect(await changes()).toEqual(["modified Home.md"]);
  });

  test("never overwrites an edited page", async () => {
    publishElsewhere({ "Home.md": "theirs" });
    write("Home.md", "mine");
    expect(await pullChanges(git)).toBe("blocked");
    expect(read("Home.md")).toBe("mine");
    expect((await getStatus(git)).behind).toBe(1);
  });

  test("never overwrites an ignored file", async () => {
    publishElsewhere({ ".gitignore": "*.png\nDraft*\n" });
    await pullChanges(git);
    write("map.png", "mine");
    write("Draft.md", "mine");
    for (const file of ["map.png", "Draft.md"]) {
      write(file, "theirs", other);
      run(other, "add", "--force", file);
    }
    publishElsewhere({});
    expect(await pullChanges(git)).toBe("blocked");
    expect(read("map.png")).toBe("mine");
    expect(read("Draft.md")).toBe("mine");
  });

  test("stops before pages that differ only in capital letters overwrite each other", async () => {
    // Linux tells them apart, so act as if this were macOS or Windows.
    run(wiki, "config", "core.ignorecase", "true");
    write("Home.md", "only here");
    publishTwin("home.md");
    await expect(pullChanges(git)).rejects.toMatchObject({ kind: "sameName" });
    await expect(publish("Mine")).rejects.toMatchObject({ kind: "sameName" });
    expect(read("Home.md")).toBe("only here");
    expect(await changes()).toEqual(["modified Home.md"]);
    expect(run(remote, "show", "master:home.md")).toBe("twin");
  });

  test("lists a page with accents once, however its name was written", async () => {
    publishTwin("Café.md".normalize("NFD"), "coffee");
    await pullChanges(git);
    expect(await changes()).toEqual([]);
    expect((await getStatus(git)).files).toHaveLength(3);
  });

  test("returns edited and deleted pages to the version on GitHub", async () => {
    write("Home.md", "mine");
    fs.rmSync(path.join(wiki, "Setup.md"));
    for (const change of (await getStatus(git)).changes) {
      await discardChange(git, change);
    }
    expect(await changes()).toEqual([]);
    expect(read("Setup.md")).toBe("setup\n");
  });
});

describe("protection", () => {
  test("never lets a link in a page write files", async () => {
    const target = path.join(root, "written");
    expect(await showPublished(git, `--output=${target}`, "Home.md")).toBe("");
    expect(fs.readdirSync(root).filter((file) => file.startsWith("written"))).toEqual([]);
    expect(await showPublished(git, "refs/remotes/origin/master", "Setup.md")).toBe("setup\n");
  });

  const isProtected = async () => {
    expect(fs.existsSync(path.join(wiki, ".vscode"))).toBe(false);
    expect(fs.lstatSync(path.join(wiki, "Link.md")).isSymbolicLink()).toBe(false);
    expect(await changes()).toEqual([]);

    // The hidden files stay in the wiki.
    write("Home.md", "mine");
    write(".DS_Store", "hidden");
    await publish("Mine");
    expect(run(remote, "ls-tree", "-r", "--name-only", "master").trim().split("\n")).toEqual([
      ".vscode/tasks.json",
      "Home.md",
      "Link.md",
      "Setup.md",
    ]);
  };

  beforeEach(() => {
    fs.symlinkSync("/etc/hosts", path.join(other, "Link.md"));
    publishElsewhere({ ".vscode/tasks.json": "{}" });
  });

  test("keeps symbolic links and editor settings off the disk", async () => {
    await pullChanges(git);
    await isProtected();
  });

  test("protects wikis from earlier versions once they have no changes", async () => {
    fs.rmSync(wiki, { recursive: true });
    run(root, "clone", "--quiet", "https://github.com/user/repo.wiki.git", wiki);
    write("Home.md", "unpublished");
    await protectOldWiki(wiki, git);
    expect(read("Home.md")).toBe("unpublished");
    expect(fs.existsSync(path.join(wiki, ".vscode"))).toBe(true);

    write("Home.md", "one\ntwo\nthree\n");
    await protectOldWiki(wiki, git);
    await isProtected();
  });

  test("leaves hidden files that the user edited in a wiki from an earlier version", async () => {
    fs.rmSync(wiki, { recursive: true });
    run(root, "clone", "--quiet", "https://github.com/user/repo.wiki.git", wiki);
    write(".vscode/tasks.json", "edited");
    write(".notes/New.md", "staged");
    run(wiki, "add", ".notes");
    await protectOldWiki(wiki, git);
    expect(read(".vscode/tasks.json")).toBe("edited");
    expect(read(".notes/New.md")).toBe("staged");
    expect(await hasOtherWork(git)).toBe(true);
  });

  test("notices work outside of the pages before a wiki is deleted", async () => {
    await pullChanges(git);
    write(".DS_Store", "");
    expect(await hasOtherWork(git)).toBe(false);
    write("Home.md", "stashed");
    run(wiki, "stash", "--quiet");
    expect(await hasOtherWork(git)).toBe(true);
  });

  test("only publishes to the wiki that was opened", async () => {
    expect(await hasWikiRemote(git, "User/Repo")).toBe(true);
    expect(await hasWikiRemote(git, "user/another")).toBe(false);
    run(wiki, "config", "remote.origin.pushurl", "https://github.com/someone/else.wiki.git");
    expect(await hasWikiRemote(git, name)).toBe(false);
  });
});
