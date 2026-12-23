import * as vscode from "vscode";
import { runGitTask } from "../git";
import { getWikiRemote } from "../wiki";
import { getWiki } from "../workspace";

export default async function initializeWiki() {
  const wiki = getWiki();
  if (!wiki || wiki.initialized) {
    return;
  }

  try {
    await runGitTask(wiki.directory, "clone", getWikiRemote(wiki.name), ".");
  } catch {
    vscode.window.showErrorMessage("Unable to clone the wiki! Check that it has at least one page on GitHub.");
  }
}
