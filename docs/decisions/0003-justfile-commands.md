# 0003. Justfile Commands

- Status: Accepted, with the linter superseded by 0004 and `vscode:prepublish` by 0007
- Date: 2026-12-21

## Context

The conventions run every command from the `Justfile` and leave `scripts` out of `package.json`. Wikiman kept `build`, `watch`, `pack`, and `lint` scripts, and `bun lint` ran the `lint` script, as [0001](0001-vs-code-extension.md) describes.

## Decision

Moved `build` and `pack` into `Justfile` recipes, ran ESLint with `bun x eslint` in `just check`, and dropped the unused `watch` script. Kept only `vscode:prepublish`, which vsce runs before packaging.

## Consequences

- ESLint stays the linter; only how it is started changed.
- Use `just pack` instead of `bun run pack` when releasing.
