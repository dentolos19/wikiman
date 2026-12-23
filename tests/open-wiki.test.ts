import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

let answer: string | undefined;
let picked: string;
let labels: string[];
let messages: string[];
let opened: string[];
let store: string;

mock.module("vscode", () => ({
  authentication: { getSession: async () => ({ accessToken: "token" }) },
  commands: { executeCommand: async (_: string, uri: string) => opened.push(uri) },
  ThemeIcon: class {},
  Uri: { file: (file: string) => file },
  window: {
    showErrorMessage: async (message: string) => void messages.push(message),
    showInformationMessage: async () => answer,
    showQuickPick: async (items: { label: string }[]) => {
      labels = items.map((item) => item.label);
      return items.find((item) => item.label === picked);
    },
  },
}));

const { default: openWiki } = await import("../src/commands/open-wiki");

const repo = (name: string, options = {}) => ({
  archived: false,
  description: null,
  full_name: name,
  has_wiki: true,
  ...options,
});

function respond(handler: (url: URL) => Response) {
  spyOn(globalThis, "fetch").mockImplementation((async (url: string) => handler(new URL(url))) as typeof fetch);
}

beforeEach(() => {
  answer = undefined;
  labels = [];
  messages = [];
  opened = [];
  picked = "user/first";
  store = fs.mkdtempSync(path.join(os.tmpdir(), "wikiman test-"));
  respond(({ searchParams }) =>
    searchParams.get("page") === "2"
      ? Response.json([repo("user/last")])
      : Response.json(
          [repo("user/first"), repo("user/old", { archived: true }), repo("user/plain", { has_wiki: false })],
          { headers: { link: '<https://api.github.com/user/repos?per_page=100&page=2>; rel="next"' } },
        ),
  );
});

afterEach(() => {
  mock.restore();
  fs.rmSync(store, { force: true, recursive: true });
});

const workspacePath = () => path.join(store, "user/first/wiki.code-workspace");
const draftPath = () => path.join(store, "user/first/wiki/Draft.md");

test("lists the wikis from every page of repositories", async () => {
  await openWiki(store);
  expect(labels).toEqual(["user/first", "user/last"]);
});

test("creates a workspace for the wiki and opens it", async () => {
  await openWiki(store);
  expect(JSON.parse(fs.readFileSync(workspacePath(), "utf8")).settings).toEqual({
    "wikiman.workspace.isWikiWorkspace": true,
    "wikiman.workspace.repoFullName": "user/first.wiki",
  });
  expect(opened).toEqual([workspacePath()]);
});

test("deletes an existing workspace only when asked to replace it", async () => {
  await openWiki(store);
  fs.writeFileSync(draftPath(), "draft");
  opened = [];

  await openWiki(store);
  expect(opened).toEqual([]);

  answer = "Open Existing";
  await openWiki(store);
  expect(opened).toEqual([workspacePath()]);
  expect(fs.existsSync(draftPath())).toBe(true);

  answer = "Replace";
  await openWiki(store);
  expect(opened).toHaveLength(2);
  expect(fs.existsSync(draftPath())).toBe(false);
});

test("reports a GitHub failure", async () => {
  respond(() => Response.json({ message: "Bad credentials" }, { status: 401 }));
  await openWiki(store);
  expect(messages[0]).toStartWith("Unable to load your repositories from GitHub! Bad credentials");
  expect(opened).toEqual([]);
});
