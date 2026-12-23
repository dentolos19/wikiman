import { afterEach, beforeEach, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getErrorKind, getGitEnvironment, runGit } from "../src/git";
import { findOpenWiki, getWikiDirectory, listWikis, removeWiki } from "../src/store";
import { getWikiPage, getWikiRemote, isRepoName, parseWikiRemote } from "../src/wiki";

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
  "",
  undefined,
  ["a/b"],
];

test("accepts the repository names that GitHub uses", () => {
  for (const name of ["dentolos19/wikiman", "some-org/my.repo_1", "user_corp/.github", "user/..config"]) {
    expect(isRepoName(name)).toBe(true);
  }
});

test("rejects names that could change the command, the host, or the folder", () => {
  for (const name of unsafeNames) {
    expect(isRepoName(name)).toBe(false);
  }
});

test("reads the repository name from GitHub wiki remotes only", () => {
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
    "https://example.com/dentolos19/wikiman.wiki.git",
    "https://github.com.example.com/dentolos19/wikiman.wiki.git",
    "https://example.com/https://github.com/dentolos19/wikiman.wiki.git",
    "https://github.com/dentolos19/wikiman.git",
    "",
  ]) {
    expect(parseWikiRemote(remote)).toBeUndefined();
  }
});

test("links to the wiki page of repositories with .wiki in their name", () => {
  expect(getWikiPage("dentolos19/wikiman")).toBe("https://github.com/dentolos19/wikiman/wiki");
  expect(parseWikiRemote("https://github.com/dentolos19/my.wiki-tools.wiki.git")).toBe("dentolos19/my.wiki-tools");
});

test("recognizes why Git failed", () => {
  const outputs = {
    auth: [
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      "remote: Permission to user/repo.wiki.git denied to sam.\nfatal: unable to access 'x': The requested URL returned error: 403",
      "git@github.com: Permission denied (publickey).",
    ],
    blocked: ["error: Your local changes to the following files would be overwritten by merge:\n\tHome.md"],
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

test("sends the token to GitHub only, and keeps it out of the arguments and the log", async () => {
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  const getHeader = (url: string) =>
    runGit(["config", "--get-urlmatch", "http.extraHeader", url], { log, token: "secret" }).catch(() => "");
  expect((await getHeader("https://github.com/user/repo.wiki.git")).trim()).toBe(
    `Authorization: Basic ${btoa("x-access-token:secret")}`,
  );
  expect(await getHeader("https://github.com.example.com/user/repo.wiki.git")).toBe("");
  expect(await getHeader("http://github.com/user/repo.wiki.git")).toBe("");

  await runGit(["clone", "--", "https://user:password@127.0.0.1:1/x.git", "x"], { log, token: "secret" }).catch(
    () => {},
  );
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.join("\n")).not.toMatch(/secret|password|Authorization/);
});

test("keeps settings from the environment, except for another repository", () => {
  const environment = getGitEnvironment(
    { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "a.b", GIT_CONFIG_VALUE_0: "c", GIT_DIR: "/elsewhere" },
    {},
  );
  expect(environment).toMatchObject({ GIT_CONFIG_COUNT: "4", GIT_CONFIG_KEY_0: "a.b" });
  expect(environment).not.toHaveProperty("GIT_DIR");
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

test("never deletes outside of the store", async () => {
  for (const name of unsafeNames) {
    await expect(removeWiki(store, name as string)).rejects.toThrow();
    expect(() => getWikiDirectory(store, name as string)).toThrow();
  }
  expect(await listWikis(store)).toHaveLength(2);
});
