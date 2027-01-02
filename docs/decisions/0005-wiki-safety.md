# 0005. Wiki Safety

- Status: Accepted, with the GitHub sign-in superseded by 0008
- Date: 2026-12-23

## Context

A window used to become a wiki window when its settings said so, and those settings also named the repository. Any folder could bring such settings. The extension therefore required Workspace Trust, and every new wiki started with a trust question about an empty folder.

Trusting a wiki is also risky by itself. A public wiki can be open for anyone to edit, and a file such as `.vscode/tasks.json` or `.markdownlint.cjs` can run code in a trusted workspace. A symbolic link can make an edit to a page change a file outside of the wiki.

Git ran in the terminal so the user could answer its prompts. The extension only learned whether a command worked, so it could not tell being offline from a conflict, and it never fetched before pushing.

## Decision

- Recognize a wiki by its folder's place in the extension's global storage. Removed the `wikiman.workspace.*` settings.
- Support Restricted Mode, since the extension no longer acts on anything that the workspace contains.
- Keep hidden files and symbolic links off the disk with a sparse checkout and `core.symlinks=false`. Wikis from earlier versions are changed over the next time they open without unpublished changes.
- Download before opening the workspace.
- Run Git out of sight and read its errors. Requests to GitHub use the token from VS Code's GitHub sign-in, passed as an environment setting that only applies to `https://github.com/`. If GitHub refuses it, Git runs once more with the user's own credentials.

Keeping the terminal was considered for people whose Git asks for a password there. The sign-in that the extension already needs covers that.

## Consequences

- A wiki opened in another VS Code profile is not recognized, because each profile has its own storage.
- Hidden files in a wiki can only be edited outside of Wikiman.
- Git needs to be 2.31 or newer for the token to reach it. Older versions fall back to the user's own credentials.
- Prompts that need a terminal, such as a signing key's passphrase, only work through a graphical prompt.
