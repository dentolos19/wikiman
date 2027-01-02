import { expect, test } from "bun:test";
import {
  checkPageTitle,
  comparePages,
  describeChanges,
  escapeLinks,
  findPage,
  findRenamedLinks,
  findWikiLinks,
  getPageFile,
  getPageTitle,
} from "../src/pages";

test("turns titles into files and back", () => {
  expect(getPageFile("  Getting  Started ")).toBe("Getting-Started.md");
  expect(getPageTitle("guides/Getting-Started.md")).toBe("Getting Started");
  expect(getPageTitle("Version-2.0.mediawiki")).toBe("Version 2.0");
  expect(getPageTitle("_Sidebar.md")).toBe("Sidebar");
  expect(getPageTitle("images/map.png")).toBe("map.png");
});

test("lists Home first, and the sidebar and other files last", () => {
  const files = ["map.png", "_Sidebar.md", "Step-10.md", "Home.md", "Step-2.md"];
  expect(files.sort(comparePages)).toEqual(["Home.md", "Step-2.md", "Step-10.md", "_Sidebar.md", "map.png"]);
});

test("rejects titles that would leave the wiki, or not open everywhere", () => {
  const files = ["Home.md", "guides/Getting-Started.md"];
  for (const title of ["Installing", "Über uns", "C++ & C#", "_Sidebar", "v2.0"]) {
    expect(checkPageTitle(title, files)).toBeUndefined();
  }
  for (const title of ["", "  ", "../secrets", "a/b", "a\\b", "C:", "a\nb", ".git", "..", "-rf", "nul", "CON.txt"]) {
    expect(checkPageTitle(title, files)).toBeString();
  }
  expect(checkPageTitle("x".repeat(201), files)).toBeString();
  expect(checkPageTitle("getting started", files)).toBe("There is already a page called getting started.");
});

test("finds wiki links, but not in code", () => {
  const text =
    "[[Home]] `[[Code]]`\n```\n[[Block]]\n```\n[[Text|Getting Started#Setup]] ``a ` [[Code]]``\n~~~\n[[Open]]";
  const links = findWikiLinks(text);
  expect(links.map(({ target }) => target)).toEqual(["Home", "Getting Started#Setup"]);
  expect(links.map(({ end, start }) => text.slice(start, end))).toEqual(["Home", "Getting Started#Setup"]);
});

test("skips indented code blocks, and long runs of backticks quickly", () => {
  expect(findWikiLinks("- step\n\n  ```md\n  [[Example]]\n  ```\n\n[[Real]]").map(({ target }) => target)).toEqual([
    "Real",
  ]);
  const start = performance.now();
  findWikiLinks("`".repeat(200_000));
  expect(performance.now() - start).toBeLessThan(2000);
});

test("finds pages the way GitHub does", () => {
  const files = ["Home.md", "guides/Getting-Started.md", "map.png"];
  for (const target of ["getting started", "Getting-Started", "Getting%20Started#top", "Getting-Started.md"]) {
    expect(findPage(target, files)).toBe("guides/Getting-Started.md");
  }
  expect(findPage("map", files)).toBeUndefined();
  expect(findPage("100%", files)).toBeUndefined();
});

test("updates links in the way they were written", () => {
  const wikiPage = "https://github.com/user/repo/wiki";
  const text = [
    "[[Old Page]] [[Text|Old-Page#top]] [[Older Page]] `[[Old Page]]`",
    '[a](Old-Page) [b](./Old-Page.md#top) [c](Old%20Page "Title") [d](https://github.com/User/Repo/wiki/Old-Page)',
    "[e](https://example.com/Old-Page) [f](#old-page) ![g](images/old.png) [h](mailto:Old-Page)",
  ].join("\n");
  const edits = findRenamedLinks(text, "Old-Page.md", "New-Name.md", wikiPage);
  const updated = edits
    .sort((a, b) => b.start - a.start)
    .reduce((result, { end, start, text }) => result.slice(0, start) + text + result.slice(end), text);
  expect(updated).toBe(
    [
      "[[New Name]] [[Text|New-Name#top]] [[Older Page]] `[[Old Page]]`",
      '[a](New-Name) [b](./New-Name.md#top) [c](New-Name "Title") [d](https://github.com/User/Repo/wiki/New-Name)',
      "[e](https://example.com/Old-Page) [f](#old-page) ![g](images/old.png) [h](mailto:Old-Page)",
    ].join("\n"),
  );
});

test("describes changes in the way GitHub does", () => {
  const change = (kind: string, file = "Getting-Started.md") => ({ file, kind });
  expect(describeChanges([change("modified")])).toBe("Updated Getting Started");
  expect(describeChanges([change("new")])).toBe("Created Getting Started");
  expect(describeChanges([change("deleted"), change("new", "Home.md")])).toBe("Updated Getting Started and Home");
  expect(describeChanges(Array.from({ length: 3 }, () => change("new")))).toBe("Updated 3 pages");
});

test("keeps page titles from becoming command links in notifications", () => {
  expect(escapeLinks("[Fix](command:evil) changed")).toBe("[Fix] (command:evil) changed");
});

test("keeps pages in different folders apart on GitLab", () => {
  const files = ["home.md", "docs/Getting-Started.md", "docs/guides/setup.md"];
  expect(getPageFile("docs / New Page")).toBe("docs/New-Page.md");
  expect(checkPageTitle("Getting Started", files, true)).toBeUndefined();
  expect(checkPageTitle("docs/getting started", files, true)).toBe(
    "There is already a page called docs/getting started.",
  );
  for (const title of ["docs/", "/docs", "../docs", "docs/../../secrets", "docs/.git/x", "a\\b"]) {
    expect(checkPageTitle(title, files, true)).toBeString();
  }

  const source = "docs/start.md";
  for (const target of [
    "docs/Getting-Started",
    "/docs/getting-started#top",
    "./Getting-Started",
    "Getting-Started.md",
  ]) {
    expect(findPage(target, files, source)).toBe("docs/Getting-Started.md");
  }
  expect(findPage("../home", files, source)).toBe("home.md");
  for (const target of ["Getting-Started", "setup", "../docs", "docs%2FGetting-Started", "../../home"]) {
    expect(findPage(target, files, source)).toBeUndefined();
  }
});

test("keeps the folder when it updates links on GitLab", () => {
  const wikiPage = "https://gitlab.com/group/project/-/wikis";
  const text = [
    "[[docs/old-page]] [[Text|docs/old-page#top]] [[old-page]]",
    "[a](docs/old-page) [b](./old-page#top) [c](old-page.md) [d](/docs/old-page.md) [e](old-page)",
    `[f](${wikiPage}/docs/old-page) [g](${wikiPage}/old-page)`,
  ].join("\n");
  const updated = findRenamedLinks(text, "docs/old-page.md", "docs/New-Name.md", wikiPage, "docs/start.md")
    .sort((a, b) => b.start - a.start)
    .reduce((result, { end, start, text }) => result.slice(0, start) + text + result.slice(end), text);
  expect(updated).toBe(
    [
      "[[docs/New-Name]] [[Text|docs/New-Name#top]] [[old-page]]",
      "[a](docs/New-Name) [b](./New-Name#top) [c](New-Name.md) [d](/docs/New-Name.md) [e](old-page)",
      `[f](${wikiPage}/docs/New-Name) [g](${wikiPage}/old-page)`,
    ].join("\n"),
  );
});
