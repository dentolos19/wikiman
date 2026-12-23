import * as vscode from "vscode";
import { runGit, runGitTask } from "../git";
import { getWikiPage, parseWikiRemote, publishChanges } from "../wiki";
import { getErrorMessage, getWiki, isWikiWorkspace } from "../workspace";

export default async function publishWiki() {
  // Check if the current workspace is a valid wiki workspace
  if (!isWikiWorkspace()) {
    vscode.window.showErrorMessage("Please open a wiki first!");
    return;
  }
  const wiki = getWiki();
  if (!wiki) {
    return;
  }
  if (!wiki.initialized) {
    vscode.window.showErrorMessage("Please initialize the wiki first!");
    return;
  }

  // Check if the local origin matches the wiki's remote
  const remoteName = await runGit(wiki.directory, "remote", "get-url", "--push", "origin").then(
    parseWikiRemote,
    () => undefined,
  );
  if (!remoteName) {
    vscode.window.showErrorMessage("Unable to find the remote repo's full name.");
    return;
  }
  if (remoteName !== wiki.name) {
    vscode.window.showErrorMessage("The git origin does not match the wiki's remote.");
    return;
  }

  // Ask user for the mode of commit
  const mode = await vscode.window.showQuickPick([
    {
      label: "Push changes as a new commit",
      description: "Recommended",
      detail: "Push your changes as a new commit.",
      iconPath: new vscode.ThemeIcon("git-commit"),
      data: false,
    },
    {
      label: "Push changes as an orphaned commit",
      description: "Advanced",
      detail: "Squash all your changes, including your previous changes, into one commit.",
      iconPath: new vscode.ThemeIcon("git-pull-request"),
      data: true,
    },
  ]);
  if (!mode) {
    return;
  }

  // Ask user to input a commit message
  const commitMessage = await vscode.window.showInputBox({
    placeHolder: "Enter a commit message...",
  });
  if (!commitMessage) {
    vscode.window.showErrorMessage("Operation cancelled! Please enter a commit message.");
    return;
  }

  // Push the changes to the wiki
  try {
    await vscode.workspace.saveAll();
    await publishChanges({
      directory: wiki.directory,
      git: (...args) => runGit(wiki.directory, ...args),
      gitTask: (...args) => runGitTask(wiki.directory, ...args),
      message: commitMessage,
      orphan: mode.data,
    });
  } catch (error) {
    vscode.window.showErrorMessage(`Unable to publish the wiki! ${getErrorMessage(error)}`);
    return;
  }

  const answer = await vscode.window.showInformationMessage("Wiki published!", "Open Wiki");
  if (answer) {
    await vscode.env.openExternal(vscode.Uri.parse(getWikiPage(wiki.name)));
  }
}
