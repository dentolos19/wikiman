import { afterEach, beforeEach, expect, mock, setDefaultTimeout, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { StoreContext } from "../src/commands/open-wiki";

type Item = { action?: string; alwaysShow?: boolean; detail?: string; kind?: number; label: string; name?: string };

/** What the user does once the items have loaded. */
let choose: (picker: Picker) => void;
let context: StoreContext;
let gitPaths: { globalValue?: string; workspaceValue?: string };
let isSignedIn: boolean;
let messages: string[];
let newWikis: string[];
let opened: string[];
let root: string;
let signIns: number;
let warnings: string[];

setDefaultTimeout(60_000);

class Picker {
  activeItems = [];
  items: Item[] = [];
  selectedItems: Item[] = [];
  accept?: () => void;
  hide?: () => void;
  private isBusy = false;

  set busy(value: boolean) {
    if (this.isBusy && !value) {
      setTimeout(() => choose(this));
    }
    this.isBusy = value;
  }
  get labels() {
    return this.items.map(({ kind, label }) => (kind === undefined ? label : `-- ${label}`));
  }
  dispose() {}
  onDidAccept(accept: () => void) {
    this.accept = accept;
  }
  onDidHide(hide: () => void) {
    this.hide = hide;
  }
  onDidTriggerItemButton() {}
  pick(label: string) {
    this.selectedItems = this.items.filter((item) => item.label === label);
    this.accept?.();
  }
  show() {}
}

mock.module("vscode", () => ({
  authentication: {
    getSession: async (_: string, __: string[], options: { createIfNone?: boolean }) => {
      if (options.createIfNone) {
        signIns += 1;
      }
      return isSignedIn ? { accessToken: "token", account: { id: "1", label: "sam" } } : undefined;
    },
  },
  commands: {
    executeCommand: async (command: string, uri: string) => command === "vscode.openFolder" && opened.push(uri),
  },
  env: {},
  extensions: { getExtension: () => undefined },
  ProgressLocation: {},
  QuickPickItemKind: { Separator: -1 },
  ThemeIcon: class {},
  Uri: { file: (file: string) => file },
  window: {
    createQuickPick: () => new Picker(),
    showErrorMessage: async (message: string) => void messages.push(message),
    showInformationMessage: async (message: string) => void messages.push(message),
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

function respond(handler: (url: URL) => Response) {
  spyOn(globalThis, "fetch").mockImplementation((async (url: string) => handler(new URL(url))) as typeof fetch);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "wikiman test-"));
  choose = (picker) => picker.pick("user/first");
  gitPaths = {};
  isSignedIn = true;
  messages = [];
  newWikis = [];
  opened = [];
  signIns = 0;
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

  respond(({ searchParams }) =>
    searchParams.get("page") === "2"
      ? Response.json([repo("user/last", { private: true })])
      : Response.json(
          [repo("user/first"), repo("user/old", { archived: true }), repo("user/plain", { has_wiki: false })],
          { headers: { link: '<https://api.github.com/user/repos?per_page=100&page=2>; rel="next"' } },
        ),
  );
});

afterEach(() => {
  delete process.env.GIT_CONFIG_GLOBAL;
  delete process.env.GIT_CONFIG_NOSYSTEM;
  mock.restore();
  fs.rmSync(root, { force: true, recursive: true });
});

const wikiPath = (name = "user/first") => path.join(context.storePath, name);
const workspacePath = () => path.join(wikiPath(), "first wiki.code-workspace");

test("lists the wikis from every page of repositories", async () => {
  let labels: string[] = [];
  choose = (picker) => {
    labels = picker.labels;
    picker.hide?.();
  };
  await openWiki(context);
  expect(labels).toEqual(["user/first", "user/last"]);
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
  expect(labels).toEqual(["-- On This Computer", "user/first", "-- On GitHub", "user/last"]);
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

test("explains a GitHub failure in the list", async () => {
  respond(() => Response.json({ message: "Bad credentials" }, { status: 401 }));
  let items: Item[] = [];
  choose = (picker) => {
    items = picker.items;
    picker.hide?.();
  };
  await openWiki(context);
  // What the user typed while the list loaded must not hide the way out.
  expect(items).toMatchObject([{ action: "signIn", alwaysShow: true, label: "Sign In to GitHub Again" }]);
  expect(warnings.join()).toContain("Bad credentials");
});

test("asks to sign in once, and stops without a message when the user declines", async () => {
  isSignedIn = false;
  await openWiki(context);
  expect(signIns).toBe(1);
  expect(messages).toEqual([]);
});
