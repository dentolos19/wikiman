import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { isWikiName } from "./wiki";

export function isWikiWorkspace() {
  return vscode.workspace.getConfiguration("wikiman").get("workspace.isWikiWorkspace") === true;
}

export function getWiki() {
  const name = vscode.workspace.getConfiguration("wikiman").get("workspace.repoFullName");
  if (!isWikiName(name)) {
    vscode.window.showErrorMessage("Invalid wiki workspace!");
    return;
  }
  const directory = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!directory) {
    vscode.window.showErrorMessage("Unable to find the wiki path!");
    return;
  }
  return {
    directory,
    initialized: fs.existsSync(path.join(directory, ".git")),
    name,
  };
}

export function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
