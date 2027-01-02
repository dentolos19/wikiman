import * as path from "node:path";
import * as vscode from "vscode";
import { countChanges } from "../commands/open-wiki";
import { listWikis, type StoredWiki } from "../store";

/** Lists the wikis on this computer. */
export class WikisView implements vscode.TreeDataProvider<StoredWiki>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<StoredWiki>;

  constructor(
    private readonly storePath: string,
    private readonly openName?: string,
  ) {
    this.view = vscode.window.createTreeView("wikiman.wikis", { treeDataProvider: this });
    // Other windows can add, change, and remove wikis.
    this.view.onDidChangeVisibility(({ visible }) => visible && this.refresh());
  }

  getChildren(wiki?: StoredWiki) {
    return wiki ? [] : listWikis(this.storePath);
  }

  async getTreeItem(wiki: StoredWiki) {
    const { directory, name } = wiki;
    const repo = path.posix.basename(name);
    const isOpen = name === this.openName;
    // The open wiki shows its changes in its own view.
    const changes = isOpen ? 0 : await countChanges(directory);
    const item = new vscode.TreeItem(repo);
    item.id = name;
    item.contextValue = isOpen ? "openWiki" : "wiki";
    item.description = [path.posix.dirname(name), isOpen && "Open", changes && `${changes} unpublished`]
      .filter(Boolean)
      .join(" · ");
    item.accessibilityInformation = { label: `${repo}, ${item.description}` };
    item.iconPath = new vscode.ThemeIcon("book");
    item.tooltip = `${name}\n${directory}`;
    if (!isOpen) {
      item.command = { arguments: [wiki], command: "wikiman.openStoredWiki", title: "Open Wiki" };
    }
    return item;
  }

  refresh() {
    this.changed.fire();
  }

  dispose() {
    vscode.Disposable.from(this.changed, this.view).dispose();
  }
}
