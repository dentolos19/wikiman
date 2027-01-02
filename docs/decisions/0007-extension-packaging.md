# 0007. Extension Packaging

- Status: Accepted
- Date: 2027-01-02

## Context

[0003](0003-justfile-commands.md) kept one script in `package.json`, `vscode:prepublish`, so the build was defined outside of the `Justfile`. `.vscodeignore` listed the files to leave out, so a new folder was published until someone added it. That happened to `scripts/`.

## Decision

Removed `vscode:prepublish`. `just package` builds the extension and then runs vsce. `.vscodeignore` leaves out everything and lists only the files to publish.

The `App Build` workflow releases that package on GitHub: a preview after every push, and a draft for each version. Publishing to the Marketplace stays a manual step, so its access token is not stored in GitHub.

## Consequences

- Publish only the `wikiman.vsix` from a draft release. Running `vsce publish` without `--packagePath` would use an old build.
- A new file that the extension needs has to be added to `.vscodeignore`.
- Pull requests package the extension, so a broken package shows up before a release.
