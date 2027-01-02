# 0004. Native Bun Tooling

- Status: Accepted, with `vscode:prepublish` and the ignore rules superseded by 0007
- Date: 2026-12-23

## Context

[0001](0001-vs-code-extension.md) kept ESLint for linting and `tsc` for development builds. Bun now lints and type checks by itself. The ESLint configuration had five rules that never reported a problem, and its packages brought in most of the vulnerable development dependencies. `tsc` left unbundled files in `out/`, which were packed into the published extension.

## Decision

Removed ESLint, its plugins, and TypeScript. `just check` runs `bun lint`, `bun fmt`, and `bun check`, and `just test` runs `bun test`. `just build` runs the same `vscode:prepublish` bundle as the published extension, with a source map for debugging.

## Consequences

- Development and published builds run the same code.
- The project needs Bun 1.5 or newer, like the other projects.
- `.vscodeignore` leaves out everything in `out/` except `extension.js`.
