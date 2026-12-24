# Agent Instructions

Wikiman is a Visual Studio Code extension that downloads a GitHub repository's wiki into its own workspace, lists its pages, and publishes changes back to GitHub. It runs in the VS Code extension host and is published to the Visual Studio Marketplace.

## Commands

- `just setup`: Install packages.
- `just install`: Install packages from the frozen lockfile.
- `just start`: Build the extension and open it in an Extension Development Host with `code`.
- `just build`: Bundle the extension into `out/extension.js` with a source map.
- `just pack`: Bundle the extension without a source map and package it as `extension.vsix` with vsce.
- `just check`: Lint, format, and type check with Bun.
- `just test`: Run the tests in `tests/`, which use local Git repositories and need no VS Code host.
- `just secure`: Check for leaked secrets, vulnerable packages, and unsafe workflows and code. Needs Docker and uv.

## Stack

TypeScript on the VS Code Extension API with Octokit, bundled by esbuild, packaged by vsce, and managed with Bun.

## Rules

- Treat everything in a wiki as untrusted, including page names, since anyone may be able to edit it. The extension runs in Restricted Mode because it never acts on workspace settings or files. See [0005](docs/decisions/0005-wiki-safety.md).
- Recognize a wiki by its place in the extension's storage, and check names with `isRepoName` before they become a path or an address.
- Run Git through `src/git.ts`, never through a shell or the terminal. Pass tokens in its options, never in arguments or addresses.
- Wrap page names in `escapeLinks` in notifications. VS Code turns `[text](command:...)` there into a link that runs commands.
- Order the steps that change a wiki so a window can close between any two of them. Download, replace, and delete whole folders by renaming them, and cover new steps in the tests that close the window. See [0006](docs/decisions/0006-wiki-recovery.md).
- Never link to a command from a wiki's text. VS Code then asks the user to trust the wiki.
- Keep code that imports `vscode` out of `src/git.ts`, `src/pages.ts`, `src/store.ts`, and `src/wiki.ts`, so `bun test` can load them.
- Add an entry to `CHANGELOG.md` and bump `version` in `package.json` for each release.

## Documentation

- [Product Specifications](PRODUCT.md)
- [Design System](DESIGN.md)
- [Documentation Guidelines](docs/README.md)
- [Releasing](docs/guides/releasing.md)
