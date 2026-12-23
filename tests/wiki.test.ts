import { expect, test } from "bun:test";
import { getWikiPage, isWikiName, parseWikiRemote } from "../src/wiki";

test("accepts the wiki names that GitHub uses", () => {
  for (const name of ["dentolos19/wikiman.wiki", "some-org/my.repo_1.wiki", "user_corp/.github.wiki"]) {
    expect(isWikiName(name)).toBe(true);
  }
});

test("rejects names that could change the command or the host", () => {
  for (const name of [
    "a/b.wiki; touch pwned",
    "a/b.wiki\ntouch pwned",
    "$(touch pwned)/b.wiki",
    "--upload-pack=x/b.wiki",
    "../../other/b.wiki",
    "a/b/c.wiki",
    "a/b",
    "",
    undefined,
    ["a/b.wiki"],
  ]) {
    expect(isWikiName(name)).toBe(false);
  }
});

test("reads the wiki name from GitHub remotes only", () => {
  for (const remote of [
    "https://github.com/dentolos19/wikiman.wiki.git\n",
    "https://dentolos19@github.com/dentolos19/wikiman.wiki.git",
    "https://github.com/dentolos19/wikiman.wiki",
    "git@github.com:dentolos19/wikiman.wiki.git",
    "ssh://git@github.com/dentolos19/wikiman.wiki.git",
  ]) {
    expect(parseWikiRemote(remote)).toBe("dentolos19/wikiman.wiki");
  }
  for (const remote of [
    "https://example.com/dentolos19/wikiman.wiki.git",
    "https://github.com.example.com/dentolos19/wikiman.wiki.git",
    "https://example.com/https://github.com/dentolos19/wikiman.wiki.git",
    "",
  ]) {
    expect(parseWikiRemote(remote)).toBeUndefined();
  }
});

test("links to the wiki page of repositories with .wiki in their name", () => {
  expect(getWikiPage("dentolos19/wikiman.wiki")).toBe("https://github.com/dentolos19/wikiman/wiki");
  expect(getWikiPage("dentolos19/my.wiki-tools.wiki")).toBe("https://github.com/dentolos19/my.wiki-tools/wiki");
});
