import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isRepoName } from "./hosts";
import { isWikiDownloaded } from "./wiki";

/** Repository owners can't start with a period, so these folders never look like a wiki. */
const temporaryPrefix = ".temporary-";

/** A wiki on this computer, kept in `<store>/<owner>/<repository>`, or in `<store>/<domain>/<group>+<project>`. */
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
  // Groups can be inside of groups, and one folder for all of them keeps a wiki from ending up inside of another.
  const [owner, ...rest] = name.split("/");
  return path.join(storePath, owner, rest.join("+"));
}

/** Names can't have a plus, so this finds the same name again. */
function getName(owner: string, folder = "") {
  return `${owner}/${folder.replaceAll("+", "/")}`;
}

export function getWikiDirectory(storePath: string, name: string) {
  return path.join(getBasePath(storePath, name), "wiki");
}

/** Finds the wiki that a folder belongs to. Only the location counts, since any folder can bring its own settings. */
export async function findOpenWiki(storePath: string, folder: string) {
  const [store, directory] = await Promise.all([storePath, folder].map((item) => fs.realpath(item).catch(() => item)));
  const [owner, repo, last, ...rest] = path.relative(store, directory).split(path.sep);
  const name = getName(owner, repo);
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
      const name = getName(owner, repo);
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

async function createWorkspace(basePath: string, name: string) {
  const title = `${path.posix.basename(name)} wiki`;
  // VS Code names the window and its recent items after this file.
  const workspacePath = path.join(basePath, `${title}.code-workspace`);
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

/** Downloads a wiki on the side, so a failure or a closed window leaves what is already here alone. */
export async function addWiki(
  storePath: string,
  name: string,
  download: (directory: string) => Promise<void>,
  replace = false,
): Promise<string> {
  const basePath = getBasePath(storePath, name);
  const isHere = () => !replace && isWikiDownloaded(path.join(basePath, "wiki"));
  if (!isHere()) {
    await cleanUp(storePath);
    const temporaryPath = path.join(storePath, `${temporaryPrefix}${randomUUID()}`);
    try {
      await download(path.join(temporaryPath, "wiki"));
      await createWorkspace(temporaryPath, name);
      // Another window can have finished the same download, and its pages can already have edits.
      if (!isHere()) {
        await removeWiki(storePath, name);
        await fs.mkdir(path.dirname(basePath), { recursive: true });
        await fs.rename(temporaryPath, basePath);
      }
    } finally {
      await fs.rm(temporaryPath, { force: true, recursive: true });
    }
  }
  return (await getStoredWiki(storePath, name))?.workspacePath ?? createWorkspace(basePath, name);
}

/** Deletes what an interrupted download or removal left behind, except from the last day, which can still be running. */
async function cleanUp(storePath: string) {
  for (const folder of (await getFolders(storePath)).filter((name) => name.startsWith(temporaryPrefix))) {
    const directory = path.join(storePath, folder);
    const { mtimeMs } = await fs.stat(directory);
    if (Date.now() - mtimeMs > 24 * 60 * 60 * 1000) {
      await fs.rm(directory, { force: true, recursive: true });
    }
  }
}

export async function removeWiki(storePath: string, name: string) {
  const basePath = getBasePath(storePath, name);
  const temporaryPath = path.join(storePath, `${temporaryPrefix}${randomUUID()}`);
  try {
    // A removal that stops half-way would look like a wiki whose pages the user deleted, so take it away as a whole.
    await fs.rename(basePath, temporaryPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw error;
  }
  await fs.rm(temporaryPath, { force: true, recursive: true });
  // Leave the owner's folder while it holds other wikis.
  await fs.rmdir(path.dirname(basePath)).catch(() => {});
}
