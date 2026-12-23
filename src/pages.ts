import * as path from "node:path";

const pageExtensions = new Set(
  "adoc asc asciidoc creole markdown md mdown mediawiki mkd mkdn org pod rdoc rest rst textile wiki"
    .split(" ")
    .map((extension) => `.${extension}`),
);

const specialPages: Record<string, string> = { _footer: "Footer", _header: "Header", _sidebar: "Sidebar" };

const wikiLinkPattern = /\[\[([^[\]\n|]+)(?:\|([^[\]\n|]+))?\]\]/g;
const markdownLinkPattern = /(\]\()([^()\s]+)(?=[)\s])/g;
// Fences can be indented, as in lists. Runs of backticks are only tried whole, or long ones take forever.
const codePattern =
  /^[ \t]*(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|$(?![\s\S]))|(?<!`)(`+)(?!`)[^\n]*?[^`\n]\2(?!`)/gm;

export function isPage(file: string) {
  return pageExtensions.has(path.extname(file).toLowerCase());
}

/** GitHub ignores folders in page addresses, and shows hyphens as spaces. */
export function getPageName(file: string) {
  return path.basename(file, path.extname(file));
}

export function getPageTitle(file: string) {
  if (!isPage(file)) {
    return path.basename(file);
  }
  const name = getPageName(file);
  return specialPages[name.toLowerCase()] ?? name.replace(/-/g, " ");
}

/** Notifications turn `[text](command:...)` into a link that runs commands, and anyone may have named the page. */
export function escapeLinks(text: string) {
  return text.replace(/\]\(/g, "] (");
}

export function isSpecialPage(file: string) {
  return isPage(file) && getPageName(file).toLowerCase() in specialPages;
}

export function isHomePage(file: string) {
  return isPage(file) && getPageName(file).toLowerCase() === "home";
}

/** Home comes first, then pages by title, then the sidebar and similar, then other files. */
export function comparePages(a: string, b: string) {
  const rank = (file: string) => (isHomePage(file) ? 0 : isSpecialPage(file) ? 2 : isPage(file) ? 1 : 3);
  return rank(a) - rank(b) || getPageTitle(a).localeCompare(getPageTitle(b), undefined, { numeric: true });
}

export function getPageFile(title: string) {
  return `${title.trim().replace(/\s+/g, "-")}.md`;
}

/** Returns what is wrong with a new title. `files` leaves out the page that is being renamed. */
export function checkPageTitle(title: string, files: string[]) {
  const name = getPageName(getPageFile(title));
  if (!title.trim()) {
    return "Enter a title.";
  }
  const invalid = /[\\/:*?"<>|\p{Cc}]/u.exec(title)?.[0];
  if (invalid) {
    return invalid.trim() ? `Page titles can't contain ${invalid}` : "Page titles can't contain control characters.";
  }
  if (/^[.-]|\.$/.test(name)) {
    return "Page titles can't start with a period or hyphen, or end with a period.";
  }
  if (/^(?:aux|con|nul|prn|com\d|lpt\d)(?:\.|$)/i.test(name)) {
    return `Windows can't open a page called ${title.trim()}.`;
  }
  if (Buffer.byteLength(name) > 200) {
    return "This title is too long.";
  }
  if (files.some((file) => isPage(file) && toKey(getPageName(file)) === toKey(name))) {
    return `There is already a page called ${name.replace(/-/g, " ")}.`;
  }
}

function toKey(name: string) {
  return name.trim().replace(/\s/g, "-").toLowerCase();
}

function decode(target: string) {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

/** Finds the page that a link points to. */
export function findPage(target: string, files: string[]) {
  const [name] = target.split("#");
  const key = toKey(decode(name).replace(/^\.?\//, ""));
  return files.find(
    (file) => isPage(file) && (toKey(getPageName(file)) === key || toKey(path.posix.basename(file)) === key),
  );
}

export type WikiLink = { end: number; start: number; target: string };

/** Blanks out code, where links are only examples, without moving the rest. */
function hideCode(text: string) {
  return text.replace(codePattern, (code) => code.replace(/[^\n]/g, " "));
}

/** Finds links written as `[[Page]]` or `[[Text|Page]]`. The range covers the target. */
export function findWikiLinks(text: string): WikiLink[] {
  return Array.from(hideCode(text).matchAll(wikiLinkPattern), ({ 0: match, 1: first, 2: second, index }) => {
    const target = second ?? first;
    const end = index + match.length - 2;
    return { end, start: end - target.length, target: target.trim() };
  });
}

/** Finds every link to a page, with the text that should replace each target. */
export function findRenamedLinks(text: string, file: string, newFile: string, wikiPage: string) {
  const newName = getPageName(newFile);
  const edits = findWikiLinks(text)
    .filter(({ target }) => findPage(target, [file]))
    .map(({ end, start, target }) => {
      const [name, anchor] = split(target);
      // Keep the way the link was written, so its visible text matches the new title.
      return { end, start, text: (/\s/.test(name) || !name.includes("-") ? getPageTitle(newFile) : newName) + anchor };
    });

  for (const { 1: opening, 2: target, index } of hideCode(text).matchAll(markdownLinkPattern)) {
    const base = target.toLowerCase().startsWith(`${wikiPage.toLowerCase()}/`)
      ? target.slice(0, wikiPage.length + 1)
      : "";
    const [name, anchor] = split(target.slice(base.length));
    if (/^[a-z][\w+.-]*:/i.test(name) || !name || !findPage(name, [file])) {
      continue;
    }
    const start = index + opening.length;
    const prefix = /^\.?\//.exec(name)?.[0] ?? "";
    const extension = isPage(name) ? path.extname(newFile) : "";
    edits.push({
      end: start + target.length,
      start,
      text: base + prefix + encodeURIComponent(newName) + extension + anchor,
    });
  }
  return edits;
}

function split(target: string) {
  const index = target.indexOf("#");
  return index < 0 ? [target, ""] : [target.slice(0, index), target.slice(index)];
}

/** A commit message in the style that GitHub uses for its own page edits. */
export function describeChanges(changes: { file: string; kind: string }[]) {
  if (changes.length === 1) {
    const [{ file, kind }] = changes;
    const verb = { deleted: "Deleted", new: "Created", renamed: "Renamed" }[kind] ?? "Updated";
    return `${verb} ${getPageTitle(file)}`;
  }
  if (changes.length === 2) {
    return `Updated ${changes.map(({ file }) => getPageTitle(file)).join(" and ")}`;
  }
  return changes.length === 0 ? "Updated wiki" : `Updated ${changes.length} pages`;
}
