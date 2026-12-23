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
  hasWikiRemote,
  protectOldWiki,
  publishChanges,
  pullChanges,
  type RunGit,
  resolveConflict,
  showPublished,
  stageRename,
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
  fs.mkdirSync(path.join(remote, "hooks"), { recursive: true });
  fs.writeFileSync(path.join(remote, "hooks/pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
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
    run(other, "checkout", "--quiet", "--orphan", "single");
    write("Setup.md", "theirs", other);
    run(other, "commit", "--quiet", "--all", "--message=Single");
    run(other, "push", "--quiet", "--force", "origin", "single:master");

    write("Home.md", "mine");
    expect(await publish("Mine")).toBe("published");
    expect(published()).toEqual(["Mine", "Single"]);
    expect(read("Setup.md")).toBe("theirs");
  });

  test("stops when the new history changed the same page", async () => {
    run(other, "checkout", "--quiet", "--orphan", "single");
    write("Home.md", "theirs", other);
    run(other, "commit", "--quiet", "--all", "--message=Single");
    run(other, "push", "--quiet", "--force", "origin", "single:master");

    write("Home.md", "mine");
    expect(await publish("Mine")).toBe("blocked");
    expect(read("Home.md")).toBe("mine");
    expect(published()).toEqual(["Single"]);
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

  test("only publishes to the wiki that was opened", async () => {
    expect(await hasWikiRemote(git, "User/Repo")).toBe(true);
    expect(await hasWikiRemote(git, "user/another")).toBe(false);
    run(wiki, "config", "remote.origin.pushurl", "https://github.com/someone/else.wiki.git");
    expect(await hasWikiRemote(git, name)).toBe(false);
  });
});
