import { afterEach, beforeEach, expect, mock, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { StoreContext } from "../src/commands/open-wiki";

type Item = {
  action?: () => unknown;
  alwaysShow?: boolean;
  detail?: string;
  kind?: number;
  label: string;
  name?: string;
};

/** What the user does once the items have loaded. */
let choose: (picker: Picker) => void;
let copied: string[];
let context: StoreContext;
let gitPaths: { globalValue?: string; workspaceValue?: string };
let messages: string[];
let newWikis: string[];
let opened: string[];
let root: string;
let warnings: string[];

const systemPath = process.env.PATH;

setDefaultTimeout(60_000);

class Picker {
  activeItems: Item[] = [];
  selectedItems: Item[] = [];
  accept?: () => void;
  private onHide?: () => void;
  private isBusy = false;
  private list: Item[] = [];

  set busy(value: boolean) {
    if (this.isBusy && !value) {
      setTimeout(() => choose(this));
    }
    this.isBusy = value;
  }
  get items() {
    return this.list;
  }
  /** VS Code selects the first item when the list changes. */
  set items(items: Item[]) {
    this.list = items;
    this.activeItems = items.filter(({ kind }) => kind === undefined).slice(0, 1);
  }
  get labels() {
    return this.items.map(({ kind, label }) => (kind === undefined ? label : `-- ${label}`));
  }
  dispose() {}
  get hide() {
    return () => this.onHide?.();
  }
  onDidAccept(accept: () => void) {
    this.accept = accept;
  }
  onDidHide(hide: () => void) {
    this.onHide = hide;
  }
  onDidTriggerItemButton() {}
  pick(label: string) {
    this.selectedItems = this.items.filter((item) => item.label === label);
    this.accept?.();
  }
  show() {}
}

mock.module("vscode", () => ({
  commands: {
    executeCommand: async (command: string, uri: string) => command === "vscode.openFolder" && opened.push(uri),
  },
  env: { clipboard: { writeText: async (text: string) => copied.push(text) } },
  extensions: { getExtension: () => undefined },
  ProgressLocation: {},
  QuickPickItemKind: { Separator: -1 },
  ThemeIcon: class {},
  Uri: { file: (file: string) => file },
  window: {
    createQuickPick: () => new Picker(),
    showErrorMessage: async (message: string) => void messages.push(message),
    showInformationMessage: async (message: string, button: string) => {
      messages.push(message);
      return button === "Copy Command" ? button : undefined;
    },
    withProgress: (_: unknown, task: (...args: unknown[]) => unknown) =>
      task({ report: () => {} }, { onCancellationRequested: () => {} }),
  },
  workspace: {
    fs: { createDirectory: async (directory: string) => fs.mkdirSync(directory, { recursive: true }) },
    getConfiguration: () => ({ inspect: () => gitPaths }),
  },
}));

const { default: openWiki } = await import("../src/commands/open-wiki");

const repo = (name: string, options = {}) => ({
  archived: false,
  description: null,
  full_name: name,
  has_wiki: true,
  private: false,
  ...options,
});

/** Puts a command line tool in front of the real one. It answers with the first pattern that matches its arguments. */
function installCli(cli: string, answers: [pattern: string, output: string, code?: number][]) {
  const cases = answers.map(([pattern, output, code = 0], index) => {
    fs.writeFileSync(path.join(root, `bin/${cli}-${index}`), output);
    return `${pattern}) cat "${root}/bin/${cli}-${index}" ${code ? `>&2; exit ${code}` : ""};;`;
  });
  fs.writeFileSync(path.join(root, "bin", cli), `#!/bin/sh\ncase "$*" in\n${cases.join("\n")}\n*) exit 1;;\nesac\n`, {
    mode: 0o755,
  });
}

const toLines = (items: unknown[]) => items.map((item) => JSON.stringify(item)).join("\n");
const signedIn: [string, string] = ["auth*git-credential*get", "username=sam\npassword=secret\n"];

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "wikiman test-"));
  choose = (picker) => picker.pick("user/first");
  gitPaths = {};
  copied = [];
  messages = [];
  newWikis = [];
  opened = [];
  warnings = [];
  context = {
    log: { info: () => {}, warn: (line: string) => warnings.push(line) } as never,
    setNewWiki: async (name) => void newWikis.push(name),
    storePath: path.join(root, "store"),
  };

  const config = path.join(root, "gitconfig");
  fs.writeFileSync(config, `[url "file://${root}/remotes/"]\ninsteadOf = https://github.com/\n`);
  process.env.GIT_CONFIG_GLOBAL = config;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  const run = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  run("init", "--quiet", "--bare", "remotes/user/first.wiki.git");
  run("clone", "--quiet", "remotes/user/first.wiki.git", "seed");
  fs.writeFileSync(path.join(root, "seed/Home.md"), "home");
  run("-C", "seed", "add", ".");
  run("-C", "seed", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "First");
  run("-C", "seed", "push", "--quiet", "origin", "HEAD");

  // Only Git stays on the path, so the tests never reach the user's own accounts.
  fs.mkdirSync(path.join(root, "bin"));
  const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  fs.symlinkSync(git, path.join(root, "bin/git"));
  process.env.PATH = [path.join(root, "bin"), "/bin"].join(path.delimiter);
  installCli("gh", [
    signedIn,
    [
      "api*user/repos*",
      toLines([
        repo("user/first"),
        repo("user/old", { archived: true }),
        repo("user/plain", { has_wiki: false }),
        repo("user/last", { private: true }),
      ]),
    ],
  ]);
});

afterEach(() => {
  process.env.PATH = systemPath;
  delete process.env.GIT_CONFIG_GLOBAL;
  delete process.env.GIT_CONFIG_NOSYSTEM;
  fs.rmSync(root, { force: true, recursive: true });
});

const wikiPath = (name = "user/first") => path.join(context.storePath, name);
const workspacePath = () => path.join(wikiPath(), "first wiki.code-workspace");

test("lists the repositories that have a wiki", async () => {
  let active: string | undefined;
  let labels: string[] = [];
  choose = (picker) => {
    active = picker.activeItems[0]?.label;
    labels = picker.labels;
    picker.hide();
  };
  await openWiki(context);
  expect(labels).toEqual(["-- On GitHub", "user/first", "user/last", "-- On GitLab", "Sign In to GitLab"]);
  // The step to sign in shows up first, but must not stay selected.
  expect(active).toBe("user/first");
  expect(opened).toEqual([]);
});

test("downloads a wiki before opening it", async () => {
  await openWiki(context);
  expect(fs.readFileSync(path.join(wikiPath(), "wiki/Home.md"), "utf8")).toBe("home");
  expect(JSON.parse(fs.readFileSync(workspacePath(), "utf8")).folders).toEqual([
    { name: "first wiki", path: "./wiki" },
  ]);
  expect(opened).toEqual([workspacePath()]);
  expect(newWikis).toEqual(["user/first"]);
});

test("opens a wiki on this computer with its unpublished changes", async () => {
  await openWiki(context);
  fs.writeFileSync(path.join(wikiPath(), "wiki/Draft.md"), "draft");
  let labels: string[] = [];
  choose = (picker) => {
    labels = picker.labels;
    picker.pick("user/first");
  };
  await openWiki(context);
  expect(labels).toEqual([
    "-- On This Computer",
    "user/first",
    "-- On GitHub",
    "user/last",
    "-- On GitLab",
    "Sign In to GitLab",
  ]);
  expect(opened).toHaveLength(2);
  expect(newWikis).toHaveLength(1);
  expect(fs.existsSync(path.join(wikiPath(), "wiki/Draft.md"))).toBe(true);
});

test("opens workspaces from earlier versions", async () => {
  fs.mkdirSync(path.join(wikiPath(), "wiki"), { recursive: true });
  fs.writeFileSync(path.join(wikiPath(), "wiki.code-workspace"), "{}");
  await openWiki(context);
  expect(opened).toEqual([path.join(wikiPath(), "wiki.code-workspace")]);
});

test("leaves nothing behind when the repository has no wiki pages", async () => {
  choose = (picker) => picker.pick("user/last");
  await openWiki(context);
  expect(messages).toEqual(["user/last has no wiki pages yet. Create the first one on GitHub, then try again."]);
  expect(opened).toEqual([]);
  expect(fs.existsSync(wikiPath("user/last"))).toBe(false);
});

test("runs the Git from the user's settings, never the workspace's", async () => {
  gitPaths = { workspaceValue: path.join(root, "workspace-git") };
  await openWiki(context);
  expect(opened).toEqual([workspacePath()]);

  gitPaths = { globalValue: path.join(root, "user-git") };
  choose = (picker) => picker.pick("user/last");
  await openWiki(context);
  expect(messages).toEqual(["Wikiman needs Git. Install it, then try again."]);
});

test("explains a failure in the list, and keeps the other hosts", async () => {
  installCli("gh", [signedIn, ["api*", "gh: Bad credentials (HTTP 401)", 1]]);
  installCli("glab", [signedIn, ["api*", "dial tcp: no such host", 1]]);
  let items: Item[] = [];
  choose = (picker) => {
    items = picker.items;
    picker.hide();
  };
  await openWiki(context);
  // What the user typed while the list loaded must not hide the way out.
  expect(items.filter(({ kind }) => kind === undefined)).toMatchObject([
    { alwaysShow: true, label: "Sign In to GitHub Again" },
    { alwaysShow: true, label: "Try GitLab Again" },
  ]);
  expect(warnings.join()).toContain("Bad credentials");
});

test("leads to the command line tool to sign in, whether it is installed or not", async () => {
  installCli("gh", [["--version", "gh version 2"]]);
  choose = (picker) => picker.pick("Sign In to GitHub");
  await openWiki(context);
  await Bun.sleep(200);
  expect(messages).toEqual(['Run "gh auth login" in a terminal to sign in to GitHub, then try again.']);
  expect(copied).toEqual(["gh auth login"]);

  choose = (picker) => picker.pick("Sign In to GitLab");
  await openWiki(context);
  await Bun.sleep(200);
  expect(messages[1]).toBe('Install the GitLab CLI and run "glab auth login" to sign in to GitLab, then try again.');
});

test("lists and downloads wikis from every GitLab that the user is signed in to", async () => {
  const host = (host: string, options = {}) => ({ api_protocol: "https", host, token_source: "keyring", ...options });
  const project = (name: string, options = {}) => ({
    path_with_namespace: name,
    visibility: "private",
    wiki_access_level: "enabled",
    ...options,
  });
  const hosts = [
    host("gitlab.com", { token_source: "none" }),
    host("git.example.com"),
    host("git.example.com:8080"),
    host("old.example.com", { api_protocol: "http" }),
  ];
  installCli("glab", [
    signedIn,
    ["auth*status*", JSON.stringify({ hosts })],
    [
      "api*--hostname*git.example.com*projects*",
      toLines([project("group/sub/project"), project("group/plain", { wiki_access_level: "disabled" })]),
    ],
  ]);
  fs.appendFileSync(
    process.env.GIT_CONFIG_GLOBAL as string,
    `[url "file://${root}/remotes/user/first.wiki.git"]\ninsteadOf = https://git.example.com/group/sub/project.wiki.git\n`,
  );
  const name = "git.example.com/group/sub/project";
  let labels: string[] = [];
  choose = (picker) => {
    labels = picker.labels;
    picker.pick(name);
  };
  await openWiki(context);
  expect(labels.slice(-2)).toEqual(["-- On git.example.com", name]);
  expect(warnings).toHaveLength(2);
  const folder = wikiPath("git.example.com/group+sub+project");
  expect(opened).toEqual([path.join(folder, "project wiki.code-workspace")]);
  expect(fs.readFileSync(path.join(folder, "wiki/Home.md"), "utf8")).toBe("home");
});
