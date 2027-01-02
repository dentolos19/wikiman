import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getErrorKind, getGitEnvironment, runGit } from "../src/git";
import { addWiki, findOpenWiki, getWikiDirectory, listWikis, removeWiki } from "../src/store";
import { getDomain, getWikiPage, getWikiRemote, isRepoName, parseWikiRemote } from "../src/hosts";

const unsafeNames = [
  "a/b; touch pwned",
  "a/b\ntouch pwned",
  "$(touch pwned)/b",
  "--upload-pack=x/b",
  "../../other/b",
  "a/..",
  "a/.",
  "../b",
  "a/b/c",
  "a\\b",
  "a",
  "gitlab.com/a",
  "gitlab.com/a/..",
  "gitlab.com/../b",
  "gitlab.com/a/b+c",
  "gitlab.com:8080/a/b",
  "-gitlab.com/a/b",
  "sam@gitlab.com/a/b",
  "github.com/a/b",
  "",
  undefined,
  ["a/b"],
];

test("accepts the repository names that GitHub and GitLab use", () => {
  for (const name of [
    "dentolos19/wikiman",
    "some-org/my.repo_1",
    "user_corp/.github",
    "user/..config",
    "gitlab.com/group/project",
    "git.example.com/group/sub-group/my.project_1",
  ]) {
    expect(isRepoName(name)).toBe(true);
  }
});

test("rejects names that could change the command, the host, or the folder", () => {
  for (const name of unsafeNames) {
    expect(isRepoName(name)).toBe(false);
  }
});

test("reads the repository name from wiki remotes only", () => {
  for (const remote of [
    "https://github.com/dentolos19/wikiman.wiki.git\n",
    "https://dentolos19@github.com/dentolos19/wikiman.wiki.git",
    "https://github.com/dentolos19/wikiman.wiki",
    "git@github.com:dentolos19/wikiman.wiki.git",
    "ssh://git@github.com/dentolos19/wikiman.wiki.git",
    getWikiRemote("dentolos19/wikiman"),
  ]) {
    expect(parseWikiRemote(remote)).toBe("dentolos19/wikiman");
  }
  for (const remote of [
    "https://gitlab.com/group/sub/project.wiki.git",
    "https://oauth2@GitLab.com/group/sub/project.wiki.git",
    "git@gitlab.com:group/sub/project.wiki.git",
    getWikiRemote("gitlab.com/group/sub/project"),
  ]) {
    expect(parseWikiRemote(remote)).toBe("gitlab.com/group/sub/project");
  }
  for (const remote of [
    // A repository on GitHub can't pass for one on another host.
    "https://github.com/gitlab.com/group/project.wiki.git",
    "https://example.com/https://github.com/dentolos19/wikiman.wiki.git",
    "https://github.com/dentolos19/wikiman.git",
    "",
  ]) {
    expect(parseWikiRemote(remote)).toBeUndefined();
  }
  expect(parseWikiRemote("https://github.com.example.com/a/b.wiki.git")).toBe("github.com.example.com/a/b");
});

test("links to the wiki page of repositories with .wiki in their name", () => {
  expect(getWikiPage("dentolos19/wikiman")).toBe("https://github.com/dentolos19/wikiman/wiki");
  expect(getWikiPage("git.example.com/group/project")).toBe("https://git.example.com/group/project/-/wikis");
  expect(getDomain("git.example.com/group/project")).toBe("git.example.com");
  expect(parseWikiRemote("https://github.com/dentolos19/my.wiki-tools.wiki.git")).toBe("dentolos19/my.wiki-tools");
});

test("recognizes why Git failed", () => {
  const outputs = {
    auth: [
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      "remote: Permission to user/repo.wiki.git denied to sam.\nfatal: unable to access 'x': The requested URL returned error: 403",
      "git@github.com: Permission denied (publickey).",
      "Author identity unknown\n\n*** Please tell me who you are.\n\nfatal: unable to auto-detect email address",
    ],
    blocked: ["error: Your local changes to the following files would be overwritten by merge:\n\tHome.md"],
    locked: ["fatal: Unable to create '/wikis/a/b/wiki/.git/index.lock': File exists."],
    notFound: ["remote: Repository not found.\nfatal: repository 'https://github.com/a/b.wiki.git/' not found"],
    offline: [
      "fatal: unable to access 'x': Could not resolve host: github.com",
      "fatal: unable to access 'x': Failed to connect to github.com port 443 after 0 ms: Couldn't connect to server",
    ],
    rejected: [
      " ! [rejected]        HEAD -> master (fetch first)",
      " ! [remote rejected] HEAD -> master (pre-receive)",
    ],
    unknown: ["fatal: not a git repository", "error: unable to unlink old 'Home.md': Permission denied"],
  };
  for (const [kind, messages] of Object.entries(outputs)) {
    for (const message of messages) {
      expect(getErrorKind(message)).toBe(kind as never);
    }
  }
});

const credentials = { domain: "github.com", password: "secret", username: "sam" };

test("sends the sign-in to its own host only, and keeps it out of the arguments and the log", async () => {
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  const getHeader = (url: string) =>
    runGit(["config", "--get-urlmatch", "http.extraHeader", url], { credentials, log }).catch(() => "");
  expect((await getHeader("https://github.com/user/repo.wiki.git")).trim()).toBe(
    `Authorization: Basic ${btoa("sam:secret")}`,
  );
  expect(await getHeader("https://github.com.example.com/user/repo.wiki.git")).toBe("");
  expect(await getHeader("http://github.com/user/repo.wiki.git")).toBe("");

  await runGit(["clone", "--", "https://user:password@127.0.0.1:1/x.git", "x"], { credentials, log }).catch(() => {});
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.join("\n")).not.toMatch(/secret|password|Authorization/);
});

test("keeps the sign-in out of errors and the log when something prints Git's environment", async () => {
  const lines: string[] = [];
  const git = path.join(root, "git");
  fs.writeFileSync(git, "#!/bin/sh\nenv >&2\necho token=secret-token >&2\nexit 1\n", { mode: 0o755 });
  const error = await runGit(["fetch"], {
    credentials: { ...credentials, password: "secret-token" },
    log: (line) => lines.push(line),
    path: git,
  }).catch((reason) => reason);
  expect(error.message).toContain("Authorization: Basic ***");
  for (const text of [error.message, lines.join("\n")]) {
    expect(text).not.toContain("secret-token");
    expect(text).not.toContain(btoa("sam:secret-token"));
  }
});

test("keeps settings from the environment, except for another repository", () => {
  const environment = getGitEnvironment(
    {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "a.b",
      GIT_CONFIG_VALUE_0: "c",
      GIT_DIR: "/elsewhere",
      GIT_OBJECT_DIRECTORY: "/elsewhere/objects",
    },
    {},
  );
  expect(environment).toMatchObject({ GIT_CONFIG_COUNT: "4", GIT_CONFIG_KEY_0: "a.b" });
  expect(environment).not.toHaveProperty("GIT_DIR");
  expect(environment).not.toHaveProperty("GIT_OBJECT_DIRECTORY");
});

let root: string;
let store: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "wikiman test-"));
  store = path.join(root, "wikis");
  for (const folder of ["user/first/wiki/images", "user/second/wiki", "other/empty"]) {
    fs.mkdirSync(path.join(store, folder), { recursive: true });
  }
  fs.writeFileSync(path.join(store, "user/first/first wiki.code-workspace"), "{}");
  fs.writeFileSync(path.join(store, "user/second/wiki.code-workspace"), "{}");
});

afterEach(() => fs.rmSync(root, { force: true, recursive: true }));

test("recognizes a wiki by its place in the store, never by its settings", async () => {
  expect(await findOpenWiki(store, path.join(store, "user/first/wiki"))).toBe("user/first");
  const outside = path.join(root, "project/user/first/wiki");
  fs.mkdirSync(outside, { recursive: true });
  for (const folder of [outside, store, path.join(store, "user/first"), path.join(store, "user/first/wiki/images")]) {
    expect(await findOpenWiki(store, folder)).toBeUndefined();
  }
});

test("lists and removes wikis one at a time", async () => {
  expect((await listWikis(store)).map(({ name }) => name)).toEqual(["user/first", "user/second"]);
  await removeWiki(store, "user/first");
  expect((await listWikis(store)).map(({ name }) => name)).toEqual(["user/second"]);
  await removeWiki(store, "user/second");
  expect(fs.existsSync(path.join(store, "user"))).toBe(false);
});

describe("downloading into the store", () => {
  const download = (content: string) => async (directory: string) => {
    fs.mkdirSync(path.join(directory, ".git"), { recursive: true });
    fs.writeFileSync(path.join(directory, ".git/index"), "");
    fs.writeFileSync(path.join(directory, "Home.md"), content);
  };
  const fail = () => Promise.reject(new Error("Offline"));
  const read = () => fs.readFileSync(path.join(store, "user/new/wiki/Home.md"), "utf8");
  const leftovers = () => fs.readdirSync(store).filter((file) => file.startsWith("."));

  test("keeps the wiki that is here when a new download fails", async () => {
    await addWiki(store, "user/new", download("mine"));
    await expect(addWiki(store, "user/new", fail, true)).rejects.toThrow("Offline");
    expect(read()).toBe("mine");
    await addWiki(store, "user/new", download("theirs"), true);
    expect(read()).toBe("theirs");
    expect(leftovers()).toEqual([]);
  });

  test("keeps edits when another window finished the same download first", async () => {
    await addWiki(store, "user/new", async (directory) => {
      await addWiki(store, "user/new", download("edited meanwhile"));
      await download("theirs")(directory);
    });
    expect(read()).toBe("edited meanwhile");
    expect(leftovers()).toEqual([]);
  });

  test("clears old leftovers, but no download that can still be running", async () => {
    for (const folder of [".temporary-old", ".temporary-new"]) {
      fs.mkdirSync(path.join(store, folder, "wiki"), { recursive: true });
    }
    fs.utimesSync(path.join(store, ".temporary-old"), 0, 0);
    await addWiki(store, "user/new", download("mine"));
    expect(leftovers()).toEqual([".temporary-new"]);
    expect((await listWikis(store)).map(({ name }) => name)).toEqual(["user/first", "user/new", "user/second"]);
  });
});

test("keeps projects in groups apart, and finds their names again", async () => {
  const names = ["gitlab.com/group/project", "gitlab.com/group/sub/project"];
  for (const name of names) {
    await addWiki(store, name, async (directory) => {
      fs.mkdirSync(path.join(directory, ".git"), { recursive: true });
      fs.writeFileSync(path.join(directory, ".git/index"), "");
    });
    expect(await findOpenWiki(store, getWikiDirectory(store, name))).toBe(name);
  }
  expect((await listWikis(store)).map(({ name }) => name)).toEqual([...names, "user/first", "user/second"]);
  await removeWiki(store, names[0]);
  expect((await listWikis(store)).map(({ name }) => name)).toEqual([names[1], "user/first", "user/second"]);
});

test("never deletes outside of the store", async () => {
  for (const name of unsafeNames) {
    await expect(removeWiki(store, name as string)).rejects.toThrow();
    expect(() => getWikiDirectory(store, name as string)).toThrow();
  }
  expect(await listWikis(store)).toHaveLength(2);
});
