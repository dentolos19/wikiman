# Agent Instructions

Wikiman is a Visual Studio Code extension that opens a GitHub repository's wiki in its own workspace and publishes changes back to GitHub. It runs in the VS Code extension host and is published to the Visual Studio Marketplace.

## Commands

- `just setup`: Install packages.
- `just install`: Install packages from the frozen lockfile.
- `just start`: Build the extension and open it in an Extension Development Host with `code`.
- `just build`: Compile TypeScript to `out/` with `tsc`.
- `just pack`: Bundle the extension with esbuild and package it as `extension.vsix` with vsce.
- `just check`: Lint with ESLint, format, and type check.

## Stack

TypeScript on the VS Code Extension API with Octokit, bundled by esbuild, packaged by vsce, and managed with Bun and ESLint.

## Rules

- Keep the `wikiman.workspace.*` settings internal; the extension writes them into each generated wiki workspace.
- Add an entry to `CHANGELOG.md` and bump `version` in `package.json` for each release.

## Documentation

- [Product Specifications](PRODUCT.md)
- [Design System](DESIGN.md)
- [Documentation Guidelines](docs/README.md)
- [Releasing](docs/guides/releasing.md)
