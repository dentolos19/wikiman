<img alt="Wikiman" src="docs/banner.png">

[![VS Code Marketplace version](https://vsmarketplacebadges.dev/version-short/dentolos19.wikiman.svg?style=flat-square&label=VS%20Code%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=dentolos19.wikiman)
[![Wiki](https://img.shields.io/badge/Wiki-GitHub-555?style=flat-square)](https://github.com/dentolos19/wikiman/wiki)

---

Wikiman is a Visual Studio Code extension for editing GitHub wikis. Pick a repository, edit its pages in their own workspace, and publish your changes with one command.

## Features

- **Open Wiki**: Open the wiki of any of your repositories.
- **Pages**: Create, rename, compare, restore, and delete pages.
- **Wiki Links**: Follow and complete `[[Page]]` links, which keep working after a rename.
- **Publish**: Combine your changes with those made on GitHub.
- **Work Offline**: Edit without a connection, and publish later.

## Usage

You need [Git](https://git-scm.com) and a repository whose wiki has at least one page.

1. Install Wikiman from the [Marketplace](https://marketplace.visualstudio.com/items?itemName=dentolos19.wikiman).
2. Select **Open Wiki** in the Command Palette, sign in to GitHub, and choose a repository.
3. Edit the pages, then select **Publish Wiki**.

Nothing changes on GitHub until you publish.

## Development

You need:

- [Bun](https://bun.sh) 1.5 or newer
- [Visual Studio Code](https://code.visualstudio.com) 1.109 or newer
- [Git](https://git-scm.com)
- [Just](https://just.systems)

```sh
just setup
just start
```

This opens the extension in a new VS Code window.

## Documentation

- [Releasing](docs/guides/releasing.md)
- [Agent Instructions](AGENTS.md)

## License

Licensed under the [MIT License](LICENSE). The icon is by [Freepik](https://flaticon.com/free-icon/wikipedia_326979).
