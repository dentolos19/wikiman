<img alt="Wikiman" src="banner.png">

---

Wikiman is a Visual Studio Code extension for editing GitHub wikis locally. Instead of cloning and pushing a wiki repository by hand in the terminal, you pick a repository, edit its pages in a dedicated workspace, and publish your changes with one command.

It signs in through VS Code's built-in GitHub authentication, lists your repositories that have a wiki, and keeps each wiki in its own workspace, away from your projects. Nothing changes on GitHub until you publish. It is available on the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=dentolos19.wikiman).

## Features

- **Open Wiki**: Pick one of your GitHub repositories with a wiki and open it in its own workspace.
- **Pages**: See every page by its title, with what you changed, and create, rename, delete, compare, or restore pages.
- **Wiki Links**: Follow and complete `[[Page]]` links, create missing pages from them, and keep them working when you rename a page.
- **Publish Wiki**: Publish your changes with a description. Changes that others made on GitHub are combined with yours, and you choose what to keep when both changed the same lines.
- **Single Commit**: Replace the wiki's history with one commit, after you confirm.
- **Work Offline**: Edit downloaded wikis without a connection, and publish later.
- **Wikis**: See the wikis on this computer, and remove them after a warning about unpublished changes.

## Tech Stack

- [Visual Studio Code Extension API](https://code.visualstudio.com/api) for views, commands, authentication, and workspaces.
- [Octokit](https://github.com/octokit/octokit.js) for listing repositories through the GitHub API.
- [TypeScript](https://www.typescriptlang.org) with [esbuild](https://esbuild.github.io) for bundling and [vsce](https://github.com/microsoft/vscode-vsce) for packaging.
- [Bun](https://bun.sh) for packages, linting, formatting, type checking, and tests.

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) 1.5 or newer
- [Visual Studio Code](https://code.visualstudio.com) 1.109 or newer
- [Git](https://git-scm.com)
- [Just](https://just.systems)

### Setup

1. Run `just setup` to install packages.

   ```sh
   just setup
   ```

2. Run `just start` to build the extension and open it in an Extension Development Host, or press <kbd>F5</kbd> in VS Code.

   ```sh
   just start
   ```

## Documentation

- [Usage Wiki](https://github.com/dentolos19/wikiman/wiki)
- [Agent Instructions](AGENTS.md)
- [Product Specifications](PRODUCT.md)
- [Design System](DESIGN.md)
- [Documentation Guidelines](docs/README.md)
- [Releasing](docs/guides/releasing.md)

## License

Licensed under the [MIT License](LICENSE). The icon is by [Freepik](https://flaticon.com/free-icon/wikipedia_326979).
