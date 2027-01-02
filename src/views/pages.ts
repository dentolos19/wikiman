import * as path from "node:path";
import * as vscode from "vscode";
import { getHost } from "../hosts";
import { count } from "../messages";
import { comparePages, getPageTitle, isHomePage, isPage, isSpecialPage } from "../pages";
import { type Change, showPublished } from "../wiki";
import type { OpenWiki } from "../workspace";

const scheme = "wikiman-page";
const publishedScheme = "wikiman-published";

const labels = { conflict: "Conflict", deleted: "Deleted", modified: "Edited", new: "New", renamed: "Renamed" };
const colors = {
  conflict: ["gitDecoration.conflictingResourceForeground", "wikiman.removedForeground"],
  deleted: ["gitDecoration.deletedResourceForeground", "wikiman.removedForeground"],
  modified: ["gitDecoration.modifiedResourceForeground", "wikiman.editedForeground"],
  new: ["gitDecoration.untrackedResourceForeground", "wikiman.newForeground"],
  renamed: ["gitDecoration.renamedResourceForeground", "wikiman.newForeground"],
};

export type PageEntry = { change?: Change; file: string };

/** Lists the pages with what publishing would change, and shows the wiki's state around them. */
export class PagesView implements vscode.TreeDataProvider<PageEntry>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  readonly view: vscode.TreeView<PageEntry>;
  private readonly statusBarItem: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[];

  constructor(private readonly wiki: OpenWiki) {
    this.view = vscode.window.createTreeView("wikiman.pages", { treeDataProvider: this });
    this.view.description = wiki.name;
    this.statusBarItem = vscode.window.createStatusBarItem("wikiman.publish", vscode.StatusBarAlignment.Left, 10);
    this.statusBarItem.name = "Publish Wiki";
    this.disposables = [
      this.changed,
      this.statusBarItem,
      this.view,
      vscode.window.registerFileDecorationProvider({
        provideFileDecoration: (uri) => {
          const kind = uri.query as keyof typeof colors;
          if (uri.scheme !== scheme || !(kind in colors)) {
            return undefined;
          }
          // Restricted Mode turns the Git extension off, and its colors with it.
          const [gitColor, ownColor] = colors[kind];
          const color = vscode.extensions.getExtension("vscode.git") ? gitColor : ownColor;
          return { color: new vscode.ThemeColor(color), tooltip: labels[kind] };
        },
      }),
      vscode.workspace.registerTextDocumentContentProvider(publishedScheme, {
        provideTextDocumentContent: ({ path: file, query }) => showPublished(wiki.git, query, file.slice(1)),
      }),
      wiki.onDidChange(() => this.update()),
    ];
  }

  getChildren(entry?: PageEntry): PageEntry[] {
    const { status } = this.wiki;
    if (entry || !status) {
      return [];
    }
    const changes = new Map(status.changes.map((change) => [change.file, change]));
    // Other files, such as images, only show up while they have changes.
    const files = new Set([...status.files.filter(isPage), ...changes.keys()]);
    return [...files].sort(comparePages).map((file) => ({ change: changes.get(file), file }));
  }

  getTreeItem({ change, file }: PageEntry): vscode.TreeItem {
    const title = getPageTitle(file);
    const conflict = this.wiki.conflicts.find((other) => other.file === file);
    const isSettled = change?.kind === "conflict" && !conflict;
    const label = change && (isSettled ? "Resolved" : labels[change.kind]);
    const folder = path.posix.dirname(file);
    const item = new vscode.TreeItem(title);
    item.id = file;
    item.accessibilityInformation = { label: [title, label].filter(Boolean).join(", ") };
    item.contextValue = [
      isHomePage(file) ? "home" : isSpecialPage(file) ? "special" : isPage(file) ? "page" : "file",
      isSettled ? "resolved" : (change?.kind ?? "published"),
    ].join(".");
    item.description = [label, folder === "." ? "" : folder].filter(Boolean).join(" · ");
    item.iconPath = new vscode.ThemeIcon(getIcon(file));
    item.resourceUri = vscode.Uri.from({ path: `/${file}`, query: isSettled ? "" : change?.kind, scheme });
    item.tooltip = [file, change?.oldFile && `Renamed from ${change.oldFile}`].filter(Boolean).join("\n");
    // VS Code keeps the focus in the view after a click only for its own command.
    item.command =
      change?.kind === "deleted" || change?.choice || conflict?.choice
        ? { arguments: [{ change, file }], command: "wikiman.openPage", title: "Open Page" }
        : { arguments: [this.wiki.getUri(file)], command: "vscode.open", title: "Open Page" };
    return item;
  }

  getParent() {
    return undefined;
  }

  update() {
    const { label } = getHost(this.wiki.name);
    const { conflicts, hasFailed, isBusy, isOffline, pending, progress, status } = this.wiki;
    const setContext = (key: string, value: boolean) =>
      vscode.commands.executeCommand("setContext", `wikiman.${key}`, value);
    void setContext("isBusy", isBusy);
    void setContext("hasFailed", hasFailed);
    void setContext("isDownloaded", this.wiki.isDownloaded);
    void setContext("isMerging", status?.merging === true);

    this.view.badge = pending > 0 ? { tooltip: `${count(pending, "change")} to publish`, value: pending } : undefined;
    this.view.message = getMessage();

    const { statusBarItem } = this;
    statusBarItem.command = isBusy ? undefined : "wikiman.publishWiki";
    statusBarItem.tooltip = `Publish ${this.wiki.name} to ${label}`;
    if (isBusy) {
      statusBarItem.text = `$(sync~spin) ${progress}...`;
      statusBarItem.tooltip = `Working on ${this.wiki.name}`;
    } else if (conflicts.length > 0) {
      statusBarItem.text = `$(warning) ${count(conflicts.length, "Conflict")}`;
    } else {
      statusBarItem.text = `$(cloud-upload) Publish ${count(pending, "Change")}`;
    }
    if (isBusy || pending > 0) {
      statusBarItem.show();
    } else {
      statusBarItem.hide();
    }
    this.changed.fire();

    function getMessage() {
      if (status?.merging) {
        return conflicts.length > 0
          ? "Choose what to keep in each page marked Conflict, then publish."
          : "Every conflict is resolved. Publish to finish.";
      }
      if (isOffline) {
        return `Can't reach ${label}. You can keep editing and publish later.`;
      }
      if (status && status.behind > 0) {
        return status.changes.length > 0
          ? `${label} has newer versions of these pages. Publish to combine them with yours.`
          : `${label} has newer versions of these pages.`;
      }
      return undefined;
    }
  }

  /** Shows a change next to the published version. */
  async compare({ change, file }: PageEntry) {
    const published = vscode.Uri.from({
      path: `/${change?.oldFile ?? file}`,
      // During a merge, this is the version that others published.
      query: `refs/remotes/origin/${this.wiki.status?.branch}`,
      scheme: publishedScheme,
    });
    if (change?.kind === "deleted") {
      await vscode.commands.executeCommand("vscode.open", published, undefined, `${getPageTitle(file)} (Deleted)`);
      return;
    }
    await vscode.commands.executeCommand(
      "vscode.diff",
      published,
      this.wiki.getUri(file),
      `${getPageTitle(file)} (${getHost(this.wiki.name).label} ↔ Yours)`,
    );
  }

  dispose() {
    vscode.Disposable.from(...this.disposables).dispose();
  }
}

function getIcon(file: string) {
  if (isHomePage(file)) {
    return "home";
  }
  if (isSpecialPage(file)) {
    return getPageTitle(file) === "Sidebar" ? "layout-sidebar-left" : "layout-panel";
  }
  return isPage(file) ? "file-text" : "file-media";
}
