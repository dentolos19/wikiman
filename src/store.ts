import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isRepoName } from "./wiki";

/** A wiki on this computer, kept in `<store>/<owner>/<repository>`. */
export type StoredWiki = {
  directory: string;
  name: string;
  workspacePath: string;
};

function getBasePath(storePath: string, name: string) {
  // The folder is deleted as a whole, so the name must never lead out of the store.
  if (!isRepoName(name)) {
    throw new Error(`Invalid repository name: ${name}`);
  }
  return path.join(storePath, ...name.split("/"));
}

export function getWikiDirectory(storePath: string, name: string) {
  return path.join(getBasePath(storePath, name), "wiki");
}

/** Finds the wiki that a folder belongs to. Only the location counts, since any folder can bring its own settings. */
export async function findOpenWiki(storePath: string, folder: string) {
  const [store, directory] = await Promise.all([storePath, folder].map((item) => fs.realpath(item).catch(() => item)));
  const [owner, repo, last, ...rest] = path.relative(store, directory).split(path.sep);
  const name = `${owner}/${repo}`;
  return last === "wiki" && rest.length === 0 && isRepoName(name) ? name : undefined;
}

export async function getStoredWiki(storePath: string, name: string): Promise<StoredWiki | undefined> {
  const basePath = getBasePath(storePath, name);
  const files = await fs.readdir(basePath).catch(() => []);
  const workspace = files.find((file) => file.endsWith(".code-workspace"));
  return workspace
    ? { directory: path.join(basePath, "wiki"), name, workspacePath: path.join(basePath, workspace) }
    : undefined;
}

export async function listWikis(storePath: string) {
  const wikis: StoredWiki[] = [];
  for (const owner of await getFolders(storePath)) {
    for (const repo of await getFolders(path.join(storePath, owner))) {
      const name = `${owner}/${repo}`;
      const wiki = isRepoName(name) ? await getStoredWiki(storePath, name) : undefined;
      if (wiki) {
        wikis.push(wiki);
      }
    }
  }
  return wikis.sort((a, b) => a.name.localeCompare(b.name));
}

async function getFolders(directory: string) {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

export async function createWorkspace(storePath: string, name: string) {
  const title = `${name.split("/")[1]} wiki`;
  // VS Code names the window and its recent items after this file.
  const workspacePath = path.join(getBasePath(storePath, name), `${title}.code-workspace`);
  await fs.writeFile(
    workspacePath,
    JSON.stringify(
      {
        folders: [{ name: title, path: "./wiki" }],
        extensions: {
          recommendations: ["DavidAnson.vscode-markdownlint", "bierner.markdown-preview-github-styles"],
        },
      },
      null,
      2,
    ),
  );
  return workspacePath;
}

export async function removeWiki(storePath: string, name: string) {
  const basePath = getBasePath(storePath, name);
  await fs.rm(basePath, { force: true, recursive: true });
  // Leave the owner's folder while it holds other wikis.
  await fs.rmdir(path.dirname(basePath)).catch(() => {});
}
