import * as path from "node:path";
import * as vscode from "vscode";
import cleanCache from "./commands/clean-cache";
import initializeWiki from "./commands/initialize-wiki";
import openWiki from "./commands/open-wiki";
import publishWiki from "./commands/publish-wiki";
import { isWikiWorkspace } from "./workspace";

export function activate(context: vscode.ExtensionContext) {
  const wikiStorePath = path.join(context.globalStorageUri.fsPath, "wikis");

  context.subscriptions.push(
    vscode.commands.registerCommand("wikiman.openWiki", () => openWiki(wikiStorePath)),
    vscode.commands.registerCommand("wikiman.publishWiki", publishWiki),
    vscode.commands.registerCommand("wikiman.cleanCache", () => cleanCache(wikiStorePath)),
  );

  if (isWikiWorkspace()) {
    void initializeWiki();
  }
}
