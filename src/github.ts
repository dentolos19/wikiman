import { Octokit } from "octokit";

export async function getWikiRepos(accessToken: string) {
  const octokit = new Octokit({ auth: accessToken });
  const repos = await octokit.paginate(octokit.rest.repos.listForAuthenticatedUser, {
    headers: {
      "X-GitHub-Api-Version": "2022-11-28",
    },
    per_page: 100,
    request: {
      signal: AbortSignal.timeout(60_000),
    },
  });
  return repos.filter((repo) => repo.has_wiki && !repo.archived);
}
