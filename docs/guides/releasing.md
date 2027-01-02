# Releasing

Wikiman is published to the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=dentolos19.wikiman) under the `dentolos19` publisher. The `App Build` workflow packages it into the [GitHub releases](https://github.com/dentolos19/wikiman/releases). It never publishes to the Marketplace.

Every push to `main` runs the workflow with `Preview`, and it can be run by hand with either environment:

- `Preview`: Replaces the [preview release](https://github.com/dentolos19/wikiman/releases/tag/release/preview), which may be unstable.
- `Production`: Drafts `release/vX.Y.Z` for the version in [`package.json`](../../package.json). GitHub creates the tag once the draft is published.

## Try a Build

Download `wikiman.vsix` from a release, then install it. To go back, install Wikiman from the Marketplace again.

```sh
code --install-extension wikiman.vsix --force
```

## Release a Version

1. Bump `version` in [`package.json`](../../package.json), and add an entry to [`CHANGELOG.md`](../../CHANGELOG.md) that links the upcoming GitHub release. Push both to `main`.
2. Draft the release. Running this again updates the draft and keeps its notes.

   ```sh
   gh workflow run build.yml --field environment=Production
   ```

3. Write the notes in the [draft](https://github.com/dentolos19/wikiman/releases).
4. Publish the drafted file to the Marketplace. Signing in needs a Visual Studio Marketplace personal access token.

   ```sh
   gh release download release/v<version> --pattern wikiman.vsix --dir dist --clobber
   bun x vsce login dentolos19
   bun x vsce publish --packagePath dist/wikiman.vsix
   ```

5. Publish the draft on GitHub.
