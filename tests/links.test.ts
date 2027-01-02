import { beforeEach, expect, mock, test } from "bun:test";
import type { OpenWiki } from "../src/workspace";

type Link = { target?: string; tooltip?: string };
type Provider = {
  provideDocumentLinks: (document: unknown) => Link[];
  resolveDocumentLink: (link: Link) => Promise<Link>;
};

let created: unknown[];
let provider: Provider;
let title: string | undefined;

mock.module("vscode", () => ({
  Disposable: { from: () => {} },
  DocumentLink: class {
    constructor(
      readonly range: unknown,
      public target?: string,
    ) {}
  },
  languages: {
    registerCompletionItemProvider: () => {},
    registerDocumentLinkProvider: (_: unknown, value: Provider) => {
      provider = value;
    },
  },
  Range: class {},
  RelativePattern: class {},
  window: { showInputBox: async () => title, showTextDocument: async () => {} },
  workspace: { applyEdit: async () => true },
  WorkspaceEdit: class {
    createFile(uri: string) {
      created.push(uri);
    }
  },
}));

const { registerLinks } = await import("../src/links");

const document = { getText: () => "[[Home]] [[Missing Page]]", positionAt: () => {}, uri: { fsPath: "/wiki/Home.md" } };

function open(name: string, files: string[]) {
  registerLinks({
    directory: "/wiki",
    getUri: (file: string) => `/wiki/${file}`,
    name,
    refresh: async () => {},
    status: { files },
  } as unknown as OpenWiki);
}

beforeEach(() => {
  created = [];
  open("user/repo", ["Home.md"]);
});

test("asks to create a missing page without a command link, which would need the user to trust the wiki", async () => {
  const [home, missing] = provider.provideDocumentLinks(document);
  expect(home).toMatchObject({ target: "/wiki/Home.md", tooltip: "Open Home" });
  expect(missing).toMatchObject({ target: undefined, tooltip: "Create Missing Page" });
  expect(created).toEqual([]);

  title = "Missing Page";
  expect((await provider.resolveDocumentLink(missing)).target).toBe("/wiki/Missing-Page.md");
  expect(created).toEqual(["/wiki/Missing-Page.md"]);
});

test("stays on the page when the user doesn't create the missing one", async () => {
  title = undefined;
  const [, missing] = provider.provideDocumentLinks(document);
  expect((await provider.resolveDocumentLink(missing)).target).toEqual(document.uri as never);
  expect(created).toEqual([]);
});

test("finds pages in folders on GitLab, and creates missing ones there", async () => {
  open("gitlab.com/group/project", ["home.md", "docs/setup.md"]);
  const text = "[[docs/setup]] [[setup]] [[./usage]] [[_TOC_]]";
  const uri = { fsPath: "/wiki/docs/start.md" };
  const [setup, root, usage, ...rest] = provider.provideDocumentLinks({ ...document, getText: () => text, uri });
  expect(setup).toMatchObject({ target: "/wiki/docs/setup.md" });
  expect(root).toMatchObject({ target: undefined, title: "setup" });
  expect(usage).toMatchObject({ target: undefined, title: "docs/usage" });
  expect(rest).toEqual([]);

  title = "docs/usage";
  expect((await provider.resolveDocumentLink(usage)).target).toBe("/wiki/docs/usage.md");
});
