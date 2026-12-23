# Agent Instructions

Wikiman is a Visual Studio Code extension that opens a GitHub repository's wiki in its own workspace and publishes changes back to GitHub. It runs in the VS Code extension host and is published to the Visual Studio Marketplace.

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

- Keep the `wikiman.workspace.*` settings internal; the extension writes them into each generated wiki workspace.
- Run Git through `src/git.ts`, never through a shell or `terminal.sendText`. Repository names and commit messages would run as commands.
- Keep code that imports `vscode` out of `src/wiki.ts`, so `bun test` can load it.
- Add an entry to `CHANGELOG.md` and bump `version` in `package.json` for each release.

## Documentation

- [Product Specifications](PRODUCT.md)
- [Design System](DESIGN.md)
- [Documentation Guidelines](docs/README.md)
- [Releasing](docs/guides/releasing.md)
