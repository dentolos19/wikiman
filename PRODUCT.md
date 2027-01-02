# Product Specifications

## Purpose

Editing a GitHub or GitLab wiki locally normally means cloning its separate `.wiki.git` repository and committing, merging, and pushing by hand. Wikiman turns that into a list of pages and a Publish button inside VS Code. Remote browsing extensions, such as Remote Repositories, cannot open wikis, and no other extension specializes in them.

## Users

Developers who maintain wikis for their own repositories on GitHub or GitLab and prefer to write them in their editor.

## Core Features

- **Open Wiki** (`wikiman.openWiki`): Lists the wikis on this computer right away, then the user's repositories on GitHub and on every GitLab they use, if they have a wiki and are not archived. It borrows the sign-in of the GitHub CLI (`gh`) and GitLab CLI (`glab`), and leads to them when one is missing. See [0008](docs/decisions/0008-command-line-sign-in.md). The wiki is downloaded before anything opens, so a failure leaves the user where they were. The workspace recommends markdownlint and GitHub-styled Markdown preview.
- **Pages**: Lists the pages by title, with what publishing would change. Pages can be created, renamed, deleted, compared with the published version, and restored. Renaming offers to update the links on other pages.
- **Wiki Links**: `[[Page]]` links open their page, offer to create a missing one without asking to trust the wiki, and complete as the user types. On GitLab, folders are part of a page's name, so links follow its rules for them.
- **Get Latest Changes** (`wikiman.getLatestChanges`): Brings in what others changed. It also runs when a wiki opens, unless `wikiman.getChangesOnOpen` is off. It never overwrites an edited or new page, even one that the wiki's `.gitignore` covers.
- **Publish Wiki** (`wikiman.publishWiki`): Saves open files, asks for a description, combines the changes with newer published ones, and pushes to the wiki's branch. When both sides changed the same lines, the user chooses what to keep in VS Code's conflict editor and publishes again, or cancels the merge.
- **Publish as a Single Commit** (`wikiman.publishWikiAsSingleCommit`): Replaces the whole history with one commit, after a confirmation. It never drops what someone else just published.
- **Wikis**: Lists the wikis on this computer. Each can be opened, downloaded again, or removed, and `wikiman.cleanCache` removes all of them. The confirmation says how many unpublished changes would be lost, and whether other files or commits would be. Downloading again keeps the old copy until the new one is complete.

## Behavior to Keep

- Nothing changes online until the user publishes.
- Being offline or refused by the host leaves every change in place, ready to publish later.
- A window that closes at any step, or a second window with the same wiki, never loses pages or publishes a deletion that the user did not make.
- When someone replaces the wiki's history, unpublished changes move on top of the new one. Pages that it removed do not come back.
- When two pages have names that the computer cannot tell apart, such as `Home` and `home` on macOS and Windows, nothing is downloaded or published until one is renamed on the website.
- Hidden files, such as `.vscode`, and symbolic links stay in the wiki but never reach the disk. A wiki can be open for anyone to edit, and those files can run code or point outside of the wiki.

## Scope

- Wikis of GitHub repositories and GitLab projects the signed-in user can access
- GitLab on its own domain, when it uses HTTPS without a port or subfolder
- Wiki workspaces stored under the extension's global storage

## Out of Scope

- GitHub Enterprise Server, Codeberg, Azure DevOps, and Confluence wikis
- Wikis of GitLab groups, and page titles that GitLab keeps inside of the page
- Special repositories, such as `dentolos19/dentolos19`, as a hub for a personal knowledge base
- Rendering or previewing wiki pages beyond VS Code's Markdown preview
