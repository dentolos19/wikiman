import { beforeEach, expect, mock, test } from "bun:test";
import type { OpenWiki } from "../src/workspace";

type Link = { target?: string; tooltip?: string };
type Provider = {
  provideDocumentLinks: (document: unknown) => Link[];
  resolveDocumentLink: (link: Link) => Promise<Link>;
};

let created: string[];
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

const document = { getText: () => "[[Home]] [[Missing Page]]", positionAt: () => {}, uri: "/wiki/Home.md" };

beforeEach(() => {
  created = [];
  registerLinks({
    getUri: (file: string) => `/wiki/${file}`,
    refresh: async () => {},
    status: { files: ["Home.md"] },
  } as unknown as OpenWiki);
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
  expect((await provider.resolveDocumentLink(missing)).target).toBe("/wiki/Home.md");
  expect(created).toEqual([]);
});
