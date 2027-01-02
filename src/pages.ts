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

/** The page's name without its folder, where hyphens stand for spaces. */
export function getPageName(file: string) {
  return path.basename(file, path.extname(file));
}

/** The page's name with its folder, which is its address on hosts that have folders. */
export function getPagePath(file: string) {
  return file.slice(0, file.length - path.extname(file).length);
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
  return `${title
    .trim()
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s+/g, "-")}.md`;
}

/**
 * Returns what is wrong with a new title. `files` leaves out the page that is being renamed. With folders, a slash puts
 * the page in one, and pages in different ones can share a name.
 */
export function checkPageTitle(title: string, files: string[], hasFolders = false) {
  const problem = (hasFolders ? title.split("/") : [title]).map(checkName).find(Boolean);
  if (problem) {
    return problem;
  }
  const getKey = (file: string) => toKey(hasFolders ? getPagePath(file) : getPageName(file));
  const key = getKey(getPageFile(title));
  if (files.some((file) => isPage(file) && getKey(file) === key)) {
    return `There is already a page called ${getPagePath(getPageFile(title)).replace(/-/g, " ")}.`;
  }
}

function checkName(title: string) {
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
}

function toKey(name: string) {
  return name.trim().replace(/\s/g, "-").toLowerCase();
}

function decode(target: string) {
  try {
    // A written-out slash isn't a folder, and replacing it as one would break the link.
    return decodeURIComponent(target.replace(/%2f/gi, "%252F"));
  } catch {
    return target;
  }
}

/** Finds the page that a link points to. `source` is the page with the link, on hosts that have folders. */
export function findPage(target: string, files: string[], source?: string) {
  const [name] = target.split("#");
  if (source === undefined) {
    const key = toKey(decode(name).replace(/^\.?\//, ""));
    return files.find(
      (file) => isPage(file) && (toKey(getPageName(file)) === key || toKey(path.posix.basename(file)) === key),
    );
  }
  const key = toKey(getLinkPath(name, source));
  return files.find((file) => isPage(file) && (toKey(getPagePath(file)) === key || toKey(file) === key));
}

/** GitLab counts from the page for files and for links that start with a period, and from the top for the rest. */
export function getLinkPath(target: string, source: string) {
  const name = decode(target);
  const isRelative = name.startsWith(".") || (!name.startsWith("/") && path.posix.extname(name) !== "");
  return path.posix.join(isRelative ? path.posix.dirname(source) : "", name).replace(/^\/+/, "");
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

/** Finds every link to a page that gets another name in the same folder, with what should replace each target. */
export function findRenamedLinks(text: string, file: string, newFile: string, wikiPage: string, source?: string) {
  const newName = getPageName(newFile);
  const edits = findWikiLinks(text)
    .filter(({ target }) => findPage(target, [file], source))
    .map(({ end, start, target }) => {
      const [folder, name, anchor] = split(target);
      // Keep the way the link was written, so its visible text matches the new title. GitLab only takes names.
      const isTitle = source === undefined && (/\s/.test(name) || !name.includes("-"));
      return { end, start, text: folder + (isTitle ? getPageTitle(newFile) : newName) + anchor };
    });

  for (const { 1: opening, 2: target, index } of hideCode(text).matchAll(markdownLinkPattern)) {
    const base = target.toLowerCase().startsWith(`${wikiPage.toLowerCase()}/`) ? target.slice(0, wikiPage.length) : "";
    const link = target.slice(base.length);
    const [folder, name, anchor] = split(link);
    if (/^[a-z][\w+.-]*:/i.test(link) || !name || !findPage(link, [file], source)) {
      continue;
    }
    const start = index + opening.length;
    const extension = isPage(name) ? path.extname(newFile) : "";
    edits.push({
      end: start + target.length,
      start,
      text: base + folder + encodeURIComponent(newName) + extension + anchor,
    });
  }
  return edits;
}

/** Splits a link into its folder, with the slash, its page, and its heading. */
function split(target: string) {
  const [, folder = "", name = "", anchor = ""] = /^([^#]*\/)?([^#]*)(.*)$/s.exec(target) ?? [];
  return [folder, name, anchor];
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
