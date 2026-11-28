<img alt="Wikiman" src="banner.png">

---

Wikiman is a Visual Studio Code extension for editing GitHub wikis locally. Instead of cloning and pushing a wiki repository by hand in the terminal, you pick a repository from the Command Palette, edit its wiki in a dedicated workspace, and publish your changes with one command.

It signs in through VS Code's built-in GitHub authentication, lists your repositories that have a wiki, and keeps each wiki in an isolated workspace in the extension's global storage. It is available on the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=dentolos19.wikiman).

## Features

- **Open Wiki**: Pick one of your GitHub repositories with a wiki and open it in its own workspace.
- **Isolated Workspaces**: Each wiki is cloned into the extension's global storage, away from your projects.
- **Publish Wiki**: Commit and push your changes with a custom message, as a new commit or a single orphaned commit.
- **Clean Cache**: Remove all locally stored wiki workspaces.

## Tech Stack

- [Visual Studio Code Extension API](https://code.visualstudio.com/api) for commands, authentication, and workspaces.
- [Octokit](https://github.com/octokit/octokit.js) for listing repositories through the GitHub API.
- [TypeScript](https://www.typescriptlang.org) with [esbuild](https://esbuild.github.io) for bundling and [vsce](https://github.com/microsoft/vscode-vsce) for packaging.
- [Bun](https://bun.sh) for packages, formatting, and type checking, with [ESLint](https://eslint.org) for linting.

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) 1.3 or newer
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
