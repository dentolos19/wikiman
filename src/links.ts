import * as vscode from "vscode";
import { findPage, findWikiLinks, getPageTitle, isPage } from "./pages";
import type { OpenWiki } from "./workspace";

/** Makes `[[Page]]` links open their page, and completes them, since VS Code's Markdown support doesn't know them. */
export function registerLinks(wiki: OpenWiki) {
  const selector: vscode.DocumentSelector = {
    language: "markdown",
    pattern: new vscode.RelativePattern(wiki.directory, "**/*"),
    scheme: "file",
  };
  const getPages = () => (wiki.status?.files ?? []).filter(isPage);

  return vscode.Disposable.from(
    vscode.languages.registerDocumentLinkProvider(selector, {
      provideDocumentLinks(document) {
        const pages = getPages();
        return findWikiLinks(document.getText()).flatMap(({ end, start, target }) => {
          const [name] = target.split("#");
          // Leave out links to a heading on this page, another website, and images.
          if (!name || name.includes(":") || (/\.\w+$/.test(name) && !isPage(name))) {
            return [];
          }
          const page = findPage(name, pages);
          const range = new vscode.Range(document.positionAt(start), document.positionAt(end));
          const link = new vscode.DocumentLink(
            range,
            page
              ? wiki.getUri(page)
              : vscode.Uri.parse(`command:wikiman.newPage?${encodeURIComponent(JSON.stringify([name]))}`),
          );
          link.tooltip = page ? `Open ${getPageTitle(page)}` : `Create ${name}`;
          return [link];
        });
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
              item.insertText = title + closing;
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
