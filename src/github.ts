import { Octokit } from "octokit";
import * as vscode from "vscode";

export async function getWikiRepos(accessToken: string) {
  const octokit = new Octokit({ auth: accessToken });
  const repos = await octokit.paginate(octokit.rest.repos.listForAuthenticatedUser, {
    headers: {
      "X-GitHub-Api-Version": "2022-11-28",
    },
    per_page: 100,
    request: {
      // The default waits 14 seconds before it reports that GitHub is out of reach.
      retries: 1,
      signal: AbortSignal.timeout(60_000),
    },
    sort: "pushed",
  });
  return repos.filter((repo) => repo.has_wiki && !repo.archived);
}

/** Gets the GitHub account, asking the user to sign in only when told to. */
export async function getSession(options: vscode.AuthenticationGetSessionOptions = { silent: true }) {
  try {
    return await vscode.authentication.getSession("github", ["repo"], options);
  } catch {
    // The user closed the sign-in, or GitHub sign-in is not available here.
    return undefined;
  }
}
