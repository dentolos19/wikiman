import * as path from "node:path";
import * as vscode from "vscode";
import { deletePage, discardPage, newPage, openPageOnline, renamePage } from "./commands/manage-pages";
import openWiki, { openWikiByName, type StoreContext } from "./commands/open-wiki";
import { cancelPublish, chooseSide, downloadOpenWiki, getLatestChanges, publishWiki } from "./commands/publish-wiki";
import { removeAllWikis, removeStoredWiki } from "./commands/remove-wiki";
import { getWikiPage } from "./hosts";
import { registerLinks } from "./links";
import { openAddress } from "./messages";
import { isHomePage } from "./pages";
import { findOpenWiki, getWikiDirectory, type StoredWiki } from "./store";
import { type PageEntry, PagesView } from "./views/pages";
import { WikisView } from "./views/wikis";
import { OpenWiki } from "./workspace";

const newWikiKey = "newWiki";

export async function activate(context: vscode.ExtensionContext) {
  const { globalState, subscriptions } = context;
  const log = vscode.window.createOutputChannel("Wikiman", { log: true });
  const storePath = path.join(context.globalStorageUri.fsPath, "wikis");
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const openName = folder?.scheme === "file" ? await findOpenWiki(storePath, folder.fsPath) : undefined;

  const store: StoreContext = {
    log,
    openName,
    setNewWiki: (name) => globalState.update(newWikiKey, name),
    storePath,
  };
  const wikis = new WikisView(storePath, openName);
  const register = (command: string, run: (...args: never[]) => unknown) =>
    subscriptions.push(vscode.commands.registerCommand(`wikiman.${command}`, run));

  subscriptions.push(log, wikis);
  register("openWiki", () => openWiki(store));
  register("cleanCache", () => removeAllWikis(store));
  register("showLog", () => log.show());
  register("refreshWikis", () => wikis.refresh());
  register("openStoredWiki", ({ name }: StoredWiki) => openWikiByName(store, name));
  register("openStoredWikiInNewWindow", ({ name }: StoredWiki) => openWikiByName(store, name, { newWindow: true }));
  // These names are from before other hosts, and keyboard shortcuts can use them.
  register("openStoredWikiOnGitHub", ({ name }: StoredWiki) => openAddress(getWikiPage(name)));
  register("downloadWikiAgain", (wiki: StoredWiki) => removeStoredWiki(store, wiki, true));
  register("removeWiki", (wiki: StoredWiki) => removeStoredWiki(store, wiki));

  if (!openName) {
    // The Command Palette hides these, but keyboard shortcuts can still reach them.
    for (const command of ["publishWiki", "publishWikiAsSingleCommit", "getLatestChanges", "newPage"]) {
      register(command, async () => {
        const button = "Open Wiki";
        if ((await vscode.window.showInformationMessage("Open a wiki first.", button)) === button) {
          await openWiki(store);
        }
      });
    }
    return;
  }

  const wiki = new OpenWiki(openName, getWikiDirectory(storePath, openName), log);
  const pages = new PagesView(wiki);
  subscriptions.push(wiki, pages, registerLinks(wiki));

  // Shortcuts act on the selected page, and menus pass the page that was clicked.
  const registerPage = (command: string, run: (entry: PageEntry) => unknown) =>
    register(command, (entry?: PageEntry) => {
      const page = entry ?? pages.view.selection[0];
      return page && run(page);
    });
  register("publishWiki", () => publishWiki(wiki));
  register("publishWikiAsSingleCommit", () => publishWiki(wiki, true));
  register("getLatestChanges", () => getLatestChanges(wiki));
  register("cancelMerge", () => cancelPublish(wiki));
  register("downloadWiki", () => downloadOpenWiki(wiki));
  register("openWikiOnGitHub", () => openAddress(getWikiPage(wiki.name)));
  register("newPage", () => newPage(wiki));
  // Only for pages that have no file to edit: deleted ones, and conflicts without text.
  registerPage("openPage", (entry) => {
    const conflict = wiki.conflicts.find(({ choice, file }) => choice && file === entry.file);
    return conflict ? chooseSide(wiki, conflict) : pages.compare(entry);
  });
  registerPage("comparePage", (entry) => pages.compare(entry));
  registerPage("deletePage", ({ change, file }) => change?.kind !== "deleted" && deletePage(wiki, file));
  registerPage("discardPage", ({ change }) => change && discardPage(wiki, change));
  registerPage("openPageOnGitHub", ({ file }) => openPageOnline(wiki, file));
  registerPage("renamePage", ({ change, file }) => change?.kind !== "deleted" && renamePage(wiki, file));

  await vscode.commands.executeCommand("setContext", "wikiman.isOpen", true);
  void openWikiWindow();

  async function openWikiWindow() {
    const isNew = globalState.get(newWikiKey) === openName;
    if (isNew) {
      await globalState.update(newWikiKey, undefined);
      await vscode.commands.executeCommand("wikiman.pages.focus");
    }
    if (!wiki.isDownloaded) {
      pages.update();
      await downloadOpenWiki(wiki);
    }
    await wiki.start();
    const home = wiki.status?.files.find(isHomePage);
    if (isNew && home && !vscode.window.activeTextEditor) {
      await vscode.commands.executeCommand("vscode.open", wiki.getUri(home));
    }
  }
}
