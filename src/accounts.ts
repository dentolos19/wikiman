import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Credentials } from "./git";
import { getDomain, getHost, github, gitlab, type Host, isRepoName } from "./hosts";

const run = promisify(execFile);

export type Repo = { description?: string; isPrivate: boolean; name: string };

/** Runs a host's command line tool without a shell. Its output can hold a password, so never log it. */
async function runCli({ cli }: Host, args: string[], input = "") {
  const running = run(cli, args, { maxBuffer: Number.POSITIVE_INFINITY, timeout: 60_000, windowsHide: true });
  // The tool can be missing, or exit before it reads its input.
  running.child.stdin?.on("error", () => {});
  running.child.stdin?.end(input);
  return (await running).stdout;
}

export async function isInstalled(host: Host) {
  return runCli(host, ["--version"]).then(
    () => true,
    ({ code }) => code !== "ENOENT",
  );
}

/** Borrows the sign-in of the host's command line tool, in the way that Git itself would. */
export async function getCredentials(host: Host, domain = host.domain): Promise<Credentials | undefined> {
  const request = `protocol=https\nhost=${domain}\n\n`;
  const output = await runCli(host, ["auth", "git-credential", "get"], request).catch(() => "");
  const [username, password] = ["username", "password"].map(
    (key) => new RegExp(`^${key}=(.+)$`, "m").exec(output)?.[1],
  );
  return username && password ? { domain, password, username } : undefined;
}

/** The name and email that the host itself puts on edits made on its website. */
export async function getIdentity(name: string) {
  const host = getHost(name);
  const domain = getDomain(name);
  const user = JSON.parse(await runCli(host, ["api", "--hostname", domain, "user"]));
  return host === gitlab
    ? { email: user.commit_email || `${user.id}-${user.username}@users.noreply.${domain}`, name: user.name }
    : { email: `${user.id}+${user.login}@users.noreply.github.com`, name: user.login };
}

/** Finds where the user is signed in. GitLab can run on other domains than its own. */
export async function getDomains(host: Host, log: (line: string) => void) {
  if (host === gitlab) {
    // This fails when any of them can't be reached, but still lists them all.
    const args = ["auth", "status", "--all", "--output", "json"];
    const output = await runCli(host, args).catch(({ stdout }) => stdout);
    try {
      const { hosts } = JSON.parse(output) as { hosts: Record<string, string | undefined>[] };
      return hosts
        .filter(({ token_source }) => token_source !== "none")
        .flatMap(({ api_protocol, host: domain = "", subfolder }) => {
          // shortcut: no ports, subfolders, or plain HTTP, add them to names in `hosts.ts` when someone needs one.
          if (isRepoName(`${domain}/group/project`) && api_protocol !== "http" && !subfolder) {
            return [domain];
          }
          log(`Wikiman can't open wikis from ${domain}. It needs HTTPS and a domain without a port or subfolder.`);
          return [];
        });
    } catch {
      // The tool is missing, or too old to list them.
    }
  }
  return (await getCredentials(host)) ? [host.domain] : [];
}

/** Lists the repositories that have a wiki, with the ones that changed last first. */
export async function getWikiRepos(host: Host, domain: string): Promise<Repo[]> {
  const list = async (address: string, ...format: string[]) => {
    const output = await runCli(host, ["api", "--hostname", domain, "--paginate", ...format, address]);
    return output
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };
  if (host === github) {
    const repos = await list("user/repos?per_page=100&sort=pushed", "--jq", ".[]");
    return repos
      .filter(({ archived, has_wiki }) => has_wiki && !archived)
      .map((repo) => ({ description: repo.description, isPrivate: repo.private, name: repo.full_name }));
  }
  const address = "projects?archived=false&membership=true&order_by=last_activity_at&per_page=100";
  const projects = await list(address, "--output", "ndjson");
  return projects
    .filter(({ wiki_access_level }) => wiki_access_level !== "disabled")
    .map((project) => ({
      description: project.description,
      isPrivate: project.visibility !== "public",
      name: `${domain}/${project.path_with_namespace}`,
    }));
}
