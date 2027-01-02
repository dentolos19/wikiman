# 0001. VS Code Extension

- Status: Accepted, with the linter and development build superseded by 0004, and Octokit by 0008
- Date: 2026-11-28

## Context

The preferred TypeScript stack targets full-stack web applications with TanStack Start on Cloudflare. Wikiman's purpose is to edit wikis inside the editor, so it has to run where the user already writes code, with access to their GitHub session, workspaces, and terminal.

## Decision

Build Wikiman as a Visual Studio Code extension in TypeScript on the VS Code Extension API. Use Octokit for the GitHub API, `tsc` for development builds, esbuild to bundle the published extension, and vsce to package it. Keep ESLint with its flat config as the linter; `bun lint` runs the project's `lint` script. Bun remains the package manager and runs formatting and type checking.

A web application was not considered, since it could not edit files in the user's editor.

## Consequences

The extension depends on VS Code's extension host, its minimum `engines.vscode` version, and Git on the user's machine. Releases go through the Visual Studio Marketplace instead of a deployment, so there is no `deploy` recipe.
