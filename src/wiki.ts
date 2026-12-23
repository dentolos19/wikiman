import * as fs from "node:fs/promises";
import * as path from "node:path";

const wikiNamePattern = /^\w[\w-]*\/[\w.-]+\.wiki$/;
const remotePattern = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])(.+?)(?:\.git)?\/?$/;

// The name comes from workspace settings, which any repository can set.
export function isWikiName(name: unknown): name is string {
  return typeof name === "string" && wikiNamePattern.test(name);
}

export function parseWikiRemote(url: string) {
  const name = remotePattern.exec(url.trim())?.[1];
  return isWikiName(name) ? name : undefined;
}

export function getWikiRemote(name: string) {
  return `https://github.com/${name}.git`;
}

export function getWikiPage(name: string) {
  return `https://github.com/${name.replace(/\.wiki$/, "")}/wiki`;
}

type PublishOptions = {
  directory: string;
  /** Runs Git out of sight and returns its output. */
  git: (...args: string[]) => Promise<string>;
  /** Runs Git where the user can follow it and answer prompts. */
  gitTask: (...args: string[]) => Promise<void>;
  message: string;
  orphan: boolean;
};

export async function publishChanges({ directory, git, gitTask, message, orphan }: PublishOptions) {
  await git("add", ".");
  if (orphan) {
    const head = (await git("symbolic-ref", "HEAD")).trim();
    await git("checkout", "--orphan", "wiki");
    try {
      await commit();
    } catch (error) {
      // Nothing was committed, so return to the previous history.
      await git("symbolic-ref", "HEAD", head);
      throw error;
    }
    await git("branch", "-M", "master");
    await gitTask("push", "--force", "origin", "master");
    return;
  }

  // Without changes, there can still be commits that an earlier attempt failed to push.
  if (await git("status", "--porcelain")) {
    await commit();
  }
  await gitTask("push", "origin", "master");

  // VS Code replaces variables such as `${file}` in task arguments, so the message goes through a file.
  async function commit() {
    const messagePath = path.join(directory, ".git", "WIKIMAN_MESSAGE");
    await fs.writeFile(messagePath, message);
    try {
      await gitTask("commit", "--file=.git/WIKIMAN_MESSAGE");
    } finally {
      await fs.rm(messagePath, { force: true });
    }
  }
}
