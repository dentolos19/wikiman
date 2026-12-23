import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { getWikiRepos } from "../github";
import { getErrorMessage } from "../workspace";

export default async function openWiki(wikiStorePath: string) {
  // Get user's github session
  let session: vscode.AuthenticationSession;
  try {
    session = await vscode.authentication.getSession("github", ["repo"], { createIfNone: true });
  } catch {
    vscode.window.showErrorMessage("Please sign in to GitHub to open a wiki!");
    return;
  }

  // Get user's repos via session
  let repos: Awaited<ReturnType<typeof getWikiRepos>>;
  try {
    repos = await getWikiRepos(session.accessToken);
  } catch (error) {
    vscode.window.showErrorMessage(`Unable to load your repositories from GitHub! ${getErrorMessage(error)}`);
    return;
  }
  if (repos.length === 0) {
    vscode.window.showInformationMessage("No editable wiki repositories were found.");
    return;
  }

  // Prompt user to select a wiki
  const repo = (
    await vscode.window.showQuickPick(
      repos.map((repo) => {
        return {
          label: repo.full_name,
          detail: repo.description ?? undefined,
          iconPath: new vscode.ThemeIcon("github"),
          data: repo,
        };
      }),
      {
        placeHolder: "Select a wiki to open...",
      },
    )
  )?.data;
  if (!repo) {
    return;
  }

  const wikiBasePath = path.join(wikiStorePath, repo.full_name);
  const wikiSourcePath = path.join(wikiBasePath, "wiki");
  const wikiWorkspacePath = path.join(wikiBasePath, "wiki.code-workspace");

  // Check if the wiki workspace already exists for that repo
  if (fs.existsSync(wikiWorkspacePath)) {
    const answer = await vscode.window.showInformationMessage(
      "This wiki already has a workspace.",
      { detail: "Replacing it deletes the changes that you have not published.", modal: true },
      "Open Existing",
      "Replace",
    );
    if (!answer) {
      return;
    }
    if (answer === "Open Existing") {
      await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(wikiWorkspacePath));
      return;
    }
  }

  // Create a wiki workspace for that repo
  try {
    await fs.promises.rm(wikiBasePath, { force: true, recursive: true });
    await fs.promises.mkdir(wikiSourcePath, { recursive: true });
    await fs.promises.writeFile(
      wikiWorkspacePath,
      JSON.stringify({
        folders: [
          {
            name: "Wiki",
            path: "./wiki",
          },
        ],
        settings: {
          "wikiman.workspace.isWikiWorkspace": true,
          "wikiman.workspace.repoFullName": `${repo.full_name}.wiki`,
        },
        extensions: {
          recommendations: ["DavidAnson.vscode-markdownlint", "bierner.markdown-preview-github-styles"],
        },
      }),
    );
  } catch {
    vscode.window.showErrorMessage("Unable to create the wiki workspace! Try to close it if it is open.");
    return;
  }

  // Open wiki workspace
  await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(wikiWorkspacePath));
}
