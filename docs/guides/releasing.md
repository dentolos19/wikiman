# Releasing

Wikiman is distributed through the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=dentolos19.wikiman) under the `dentolos19` publisher.

## Package

1. Bump `version` in [`package.json`](../../package.json) and add an entry to [`CHANGELOG.md`](../../CHANGELOG.md) that links the upcoming GitHub release.
2. Run `just check` and `just test`.

   ```sh
   just check
   just test
   ```

3. Package the extension. The `vscode:prepublish` script bundles `src/extension.ts` into `out/extension.js` with esbuild, and vsce writes `extension.vsix`.

   ```sh
   just package
   ```

4. Optionally, install the package locally to try it.

   ```sh
   code --install-extension extension.vsix
   ```

## Publish

1. Sign in as the `dentolos19` publisher with a Visual Studio Marketplace personal access token.

   ```sh
   bunx vsce login dentolos19
   ```

2. Publish the packaged extension.

   ```sh
   bunx vsce publish --packagePath extension.vsix
   ```

3. Create a GitHub release tagged `v<version>` with the release notes, matching the `CHANGELOG.md` link.
