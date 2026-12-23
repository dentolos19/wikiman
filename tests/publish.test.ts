import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { publishChanges } from "../src/wiki";

let root: string;
let remote: string;
let wiki: string;

const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function run(directory: string, ...args: string[]) {
  return execFileSync("git", args, { cwd: directory, encoding: "utf8", env, stdio: "pipe" });
}

function write(content: string) {
  fs.writeFileSync(path.join(wiki, "Home.md"), content);
}

function publish(message: string, orphan = false) {
  return publishChanges({
    directory: wiki,
    git: async (...args) => run(wiki, ...args),
    gitTask: async (...args) => void run(wiki, ...args),
    message,
    orphan,
  });
}

const published = () => run(remote, "log", "--format=%s", "master").trim().split("\n");

beforeEach(() => {
  // The space matches the global storage path on macOS.
  root = fs.mkdtempSync(path.join(os.tmpdir(), "wikiman test-"));
  remote = path.join(root, "remote.git");
  wiki = path.join(root, "wiki");
  run(root, "init", "--quiet", "--bare", "--initial-branch=master", remote);
  run(root, "clone", "--quiet", remote, wiki);
  run(wiki, "config", "user.name", "Test");
  run(wiki, "config", "user.email", "test@example.com");
  write("first");
  run(wiki, "add", ".");
  run(wiki, "commit", "--quiet", "--message=First");
  run(wiki, "push", "--quiet", "origin", "master");
});

afterEach(() => fs.rmSync(root, { force: true, recursive: true }));

test("publishes a new commit with the message as typed", async () => {
  const message = 'Used `touch pwned` and $(touch pwned) in "${file}"';
  write("second");
  await publish(message);
  expect(published()).toEqual([message, "First"]);
  expect(fs.readdirSync(wiki).sort()).toEqual([".git", "Home.md"]);
  expect(fs.existsSync(path.join(wiki, ".git/WIKIMAN_MESSAGE"))).toBe(false);
});

test("pushes earlier commits when there is nothing new to commit", async () => {
  write("second");
  run(wiki, "commit", "--quiet", "--all", "--message=Second");
  await publish("Unused");
  expect(published()).toEqual(["Second", "First"]);
});

test("replaces the history with an orphaned commit", async () => {
  write("second");
  await publish("Squashed", true);
  expect(published()).toEqual(["Squashed"]);
  expect(run(remote, "show", "master:Home.md")).toBe("second");

  write("third");
  await publish("Squashed again", true);
  expect(published()).toEqual(["Squashed again"]);
});

test("keeps the history and changes when an orphaned commit fails", async () => {
  const hook = path.join(wiki, ".git/hooks/pre-commit");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  write("second");
  await expect(publish("Squashed", true)).rejects.toThrow();
  expect(run(wiki, "log", "--format=%s", "master").trim()).toBe("First");
  expect(run(wiki, "branch", "--show-current").trim()).toBe("master");

  fs.rmSync(hook);
  await publish("Second");
  expect(published()).toEqual(["Second", "First"]);
});

test("fails when the push is rejected", async () => {
  fs.rmSync(remote, { recursive: true });
  write("second");
  await expect(publish("Second")).rejects.toThrow();
});
