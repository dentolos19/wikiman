# Agent Instructions

Wikiman is a Visual Studio Code extension that downloads the wiki of a GitHub or GitLab repository into its own workspace, lists its pages, and publishes changes back. It runs in the VS Code extension host and is published to the Visual Studio Marketplace.

## Commands

- `just start`: Builds the extension and opens it in a new VS Code window.
- `just install`: Packages the extension and installs it in your own VS Code.
- `just package`: Builds the extension and writes the publishable `dist/wikiman.vsix`. The `App Build` workflow runs it and releases the file.
- `just check`: Lints, formats, and type checks.
- `just test`: Runs every test. They use local Git repositories and need no VS Code.
- `bun test tests/<name>.test.ts`: Runs one test file.
- `just secure`: Checks for leaked secrets, vulnerable packages, and unsafe workflows and code. Needs Docker and uv.

## Rules

- Treat everything in a wiki as untrusted, including page names, since anyone may be able to edit it. The extension runs in Restricted Mode because it never acts on workspace settings or files. See [0005](docs/decisions/0005-wiki-safety.md).
- Recognize a wiki by its place in the extension's storage, and check names with `isRepoName` before they become a path or an address.
- Run Git through `src/git.ts`, never through a shell or the terminal. Pass sign-ins in its options, never in arguments or addresses.
- Get sign-ins and repositories through `gh` and `glab` in `src/accounts.ts`, never from VS Code. Never log their output, which can hold a password. See [0008](docs/decisions/0008-command-line-sign-in.md).
- Take names, addresses, and what differs between GitHub and GitLab from `src/hosts.ts`, and never write a website's name into a message. On GitLab, folders are part of a page's name.
- Wrap page names in `escapeLinks` in notifications. VS Code turns `[text](command:...)` there into a link that runs commands.
- Order the steps that change a wiki so a window can close between any two of them. Download, replace, and delete whole folders by renaming them, and cover new steps in the tests that close the window. See [0006](docs/decisions/0006-wiki-recovery.md).
- Never link to a command from a wiki's text. VS Code then asks the user to trust the wiki.
- Keep code that imports `vscode` out of `src/accounts.ts`, `src/git.ts`, `src/hosts.ts`, `src/pages.ts`, `src/store.ts`, and `src/wiki.ts`, so `bun test` can load them.
- Add every file that the published extension needs to `.vscodeignore`, which leaves out everything else. See [0007](docs/decisions/0007-extension-packaging.md).
- Add an entry to `CHANGELOG.md` and bump `version` in `package.json` for each release.

## Documentation

- [Product Specifications](PRODUCT.md)
- [Design System](DESIGN.md)
- [Documentation Guidelines](docs/README.md)
- [Releasing](docs/guides/releasing.md)
