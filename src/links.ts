import * as path from "node:path";
import * as vscode from "vscode";
import { newPage } from "./commands/manage-pages";
import { getHost } from "./hosts";
import { findPage, findWikiLinks, getLinkPath, getPagePath, getPageTitle, isPage } from "./pages";
import type { OpenWiki } from "./workspace";

/** A link that asks to create its page. Linking to a command instead would make VS Code ask to trust the wiki. */
class MissingPageLink extends vscode.DocumentLink {
  constructor(
    range: vscode.Range,
    readonly source: vscode.Uri,
    readonly title: string,
  ) {
    super(range);
  }
}

/** Makes `[[Page]]` links open their page, and completes them, since VS Code's Markdown support doesn't know them. */
export function registerLinks(wiki: OpenWiki) {
  const selector: vscode.DocumentSelector = {
    language: "markdown",
    pattern: new vscode.RelativePattern(wiki.directory, "**/*"),
    scheme: "file",
  };
  const { hasFolders } = getHost(wiki.name);
  const getPages = () => (wiki.status?.files ?? []).filter(isPage);

  return vscode.Disposable.from(
    vscode.languages.registerDocumentLinkProvider(selector, {
      provideDocumentLinks(document) {
        const pages = getPages();
        const source = hasFolders
          ? path.relative(wiki.directory, document.uri.fsPath).replaceAll(path.sep, "/")
          : undefined;
        return findWikiLinks(document.getText()).flatMap(({ end, start, target: text }) => {
          const [name] = text.split("#");
          // Leave out links to a heading on this page, another website, and images, and the table of contents.
          if (!name || name === "_TOC_" || name.includes(":") || (/\.\w+$/.test(name) && !isPage(name))) {
            return [];
          }
          const page = findPage(name, pages, source);
          const range = new vscode.Range(document.positionAt(start), document.positionAt(end));
          const link = page
            ? new vscode.DocumentLink(range, wiki.getUri(page))
            : new MissingPageLink(range, document.uri, source === undefined ? name : getLinkPath(name, source));
          link.tooltip = page ? `Open ${getPageTitle(page)}` : `Create ${name}`;
          return [link];
        });
      },
      // VS Code asks for the target of these on a click, and shows an error without one.
      async resolveDocumentLink(link) {
        if (link instanceof MissingPageLink) {
          link.target = (await newPage(wiki, link.title)) ?? link.source;
        }
        return link;
      },
    }),
    vscode.languages.registerCompletionItemProvider(
      selector,
      {
        provideCompletionItems(document, position) {
          const line = document.lineAt(position).text;
          const typed = /\[\[(?:[^[\]|]*\|)?([^[\]|]*)$/.exec(line.slice(0, position.character))?.[1];
          if (typed === undefined) {
            return;
          }
          const range = new vscode.Range(position.translate(0, -typed.length), position);
          // The editor closes brackets by itself, but not always.
          const closing = "]]".slice(/^\]{0,2}/.exec(line.slice(position.character))?.[0].length);
          return getPages()
            .filter((page) => !/^_/.test(page))
            .map((page, index) => {
              const title = getPageTitle(page);
              const item = new vscode.CompletionItem(title, vscode.CompletionItemKind.File);
              item.detail = page;
              item.filterText = title;
              // GitLab only takes names, and folders are part of them.
              item.insertText = (hasFolders ? getPagePath(page) : title) + closing;
              item.range = range;
              item.sortText = String(index).padStart(5, "0");
              return item;
            });
        },
      },
      "[",
      "|",
    ),
  );
}
