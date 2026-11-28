# 0002. Marketplace Changelog

- Status: Accepted
- Date: 2026-11-28

## Context

The documentation guidelines limit top-level documents to `AGENTS.md`, `PRODUCT.md`, `DESIGN.md`, and `README.md`. The Visual Studio Marketplace shows a `CHANGELOG.md` from the package root on the extension's Changelog tab.

## Decision

Keep `CHANGELOG.md` at the root. Each entry names the version and release date and links to the matching GitHub release for details.

## Consequences

Every release adds a `CHANGELOG.md` entry alongside the `version` bump in `package.json`.
