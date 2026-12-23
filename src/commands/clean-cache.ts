import * as fs from "node:fs";
import * as vscode from "vscode";

export default async function cleanCache(wikiStorePath: string) {
  if (!fs.existsSync(wikiStorePath)) {
    vscode.window.showInformationMessage("Cache is already clean!");
    return;
  }

  const answer = await vscode.window.showWarningMessage(
    "Delete all locally stored wikis?",
    { detail: "Changes that you have not published will be lost.", modal: true },
    "Delete",
  );
  if (answer !== "Delete") {
    return;
  }

  try {
    await fs.promises.rm(wikiStorePath, { recursive: true });
    vscode.window.showInformationMessage("Cache cleaned successfully!");
  } catch {
    vscode.window.showErrorMessage("Failed to clean cache! Try to close any open wiki workspaces.");
  }
}
