/** A website with wikis, and the command line tool that the user signs in to it with. */
export type Host = {
  cli: string;
  cliPage: string;
  /** Where most of its users are. */
  domain: string;
  /** Whether folders are part of a page's address, so pages in different ones can share a name. */
  hasFolders: boolean;
  label: string;
  wikiPath: string;
};

export const github: Host = {
  cli: "gh",
  cliPage: "https://cli.github.com",
  domain: "github.com",
  hasFolders: false,
  label: "GitHub",
  wikiPath: "wiki",
};

export const gitlab: Host = {
  cli: "glab",
  cliPage: "https://docs.gitlab.com/cli/",
  domain: "gitlab.com",
  hasFolders: true,
  label: "GitLab",
  wikiPath: "-/wikis",
};

const githubNamePattern = /^\w[\w-]*\/(?!\.{1,2}$)[\w.-]+$/;
// GitLab can run on any domain, and its projects can be in groups inside of groups.
const gitlabNamePattern =
  /^(?!github\.com\/)[a-z\d][a-z\d-]*(?:\.[a-z\d][a-z\d-]*)+(?:\/(?!\.{1,2}(?:\/|$))[\w.][\w.-]*){2,}$/;
const remotePattern = /^(?:https:\/\/(?:[^@/]+@)?([^/:@]+)\/|(?:ssh:\/\/)?git@([^/:@]+)[:/])(.+?)\.wiki(?:\.git)?\/?$/i;

/**
 * Checks a name before it becomes a path or an address. It is `owner/repository` on GitHub, and starts with the domain
 * on GitLab, such as `gitlab.com/group/project`.
 */
export function isRepoName(name: unknown): name is string {
  return typeof name === "string" && (githubNamePattern.test(name) || gitlabNamePattern.test(name));
}

/** Only domains have a period, since GitHub doesn't allow one in an owner's name. */
export function getHost(name: string) {
  return name.split("/")[0].includes(".") ? gitlab : github;
}

export function getDomain(name: string) {
  return getHost(name) === gitlab ? name.split("/")[0] : github.domain;
}

function getRepoPage(name: string) {
  return `https://${getHost(name) === gitlab ? name : `${github.domain}/${name}`}`;
}

export function getWikiRemote(name: string) {
  return `${getRepoPage(name)}.wiki.git`;
}

export function getWikiPage(name: string) {
  return `${getRepoPage(name)}/${getHost(name).wikiPath}`;
}

export function parseWikiRemote(url: string) {
  const match = remotePattern.exec(url.trim());
  if (!match) {
    return;
  }
  const [, webDomain, sshDomain, path] = match;
  const domain = (webDomain ?? sshDomain).toLowerCase();
  const name = domain === github.domain ? path : `${domain}/${path}`;
  return isRepoName(name) && getDomain(name) === domain ? name : undefined;
}
