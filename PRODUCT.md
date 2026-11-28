# Product Specifications

## Purpose

Editing a GitHub wiki locally normally means cloning its separate `.wiki.git` repository and committing and pushing by hand. Wikiman turns that into Command Palette commands inside VS Code. Remote browsing extensions, such as Remote Repositories, cannot open wikis, and no other extension specializes in them.

## Users

Developers who maintain wikis for their own GitHub repositories and prefer to write them in their editor.

## Core Features

- **Open Wiki** (`wikiman.openWiki`): Signs in with VS Code's GitHub authentication using the `repo` scope, lists the user's repositories that have a wiki and are not archived, and opens the chosen one. It creates a `.code-workspace` file in the extension's global storage, or reopens or replaces an existing one, and recommends markdownlint and GitHub-styled Markdown preview.
- **Wiki Initialization**: When a wiki workspace opens for the first time, the extension clones the wiki repository into it through the integrated terminal.
- **Publish Wiki** (`wikiman.publishWiki`): Checks that the workspace's Git remote matches the wiki, asks for a commit mode and message, and pushes to `master`. The new commit mode adds a commit; the orphaned commit mode squashes the whole history into one commit and force-pushes.
- **Clean Cache** (`wikiman.cleanCache`): Deletes every stored wiki workspace.

## Scope

- GitHub wikis for repositories the signed-in user can access
- Wiki workspaces stored under the extension's global storage

## Out of Scope

- GitLab, Codeberg, and Azure DevOps wikis
- Special repositories, such as `dentolos19/dentolos19`, as a hub for a personal knowledge base
- Rendering or previewing wiki pages beyond VS Code's Markdown preview
