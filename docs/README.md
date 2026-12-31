# Documentation Guidelines

Write documentation for the next agent or engineer. Keep each file short, factual, and current. Link to code instead of duplicating it.

## Writing Style

- Use American English.
- Use Title Case for headings and short phrases, such as link text and table headers.
- End full sentences with periods, including in bullets. Leave fragments, such as link lists and prerequisites, without periods.
- Use bold sparingly for key terms, with punctuation outside the markers: `**Key Term**: Content`.

## Root Files

- [`README.md`](../README.md): The public overview for humans and the Visual Studio Marketplace page. It links to the other documents instead of repeating them, and its Development section is the canonical quick start.
- [`AGENTS.md`](../AGENTS.md): The index. It holds general instructions, commands, and links to the other documents. It is read first, so keep it brief. If `CLAUDE.md` is needed, it contains only `@AGENTS.md`.
- [`PRODUCT.md`](../PRODUCT.md): What is being built and why. It covers the purpose, users, core features, and scope, including what is out of scope.
- [`DESIGN.md`](../DESIGN.md): How it should look and feel. It covers the native VS Code components the extension uses and its branding.
- [`CHANGELOG.md`](../CHANGELOG.md): Release history shown on the Visual Studio Marketplace. See [0002](decisions/0002-marketplace-changelog.md).

Use these exact top-level headings:

- `AGENTS.md`: `# Agent Instructions`
- `PRODUCT.md`: `# Product Specifications`
- `DESIGN.md`: `# Design System`
- `docs/README.md`: `# Documentation Guidelines`

## Agent Instructions

- Include only what agents cannot see from the code: how to verify work, misleading patterns, decisions made elsewhere, and corrections made more than once. Leave out stack, folder, and code descriptions, which go stale and are quicker to read from the source.
- List the commands for verifying work and any whose use is not obvious, in `Justfile` order. Leave the rest to `just --list`.
- Enforce rules that cannot have exceptions with a check, hook, or permission rule instead of stronger wording.
- Under `## Documentation`, link to guides, not individual decisions or plans. A rule may link to the decision it comes from.

## Documentation Folder

```text
docs/
|-- README.md
|-- banner.png
|-- decisions/
|   `-- 0001-<title>.md
|-- guides/
|   `-- <topic>.md
`-- plans/
    `-- <yyyy-mm-dd>-<title>.md
```

- `README.md`: These guidelines. Keep them in sync when the project's conventions change.
- `banner.png`: The banner at the top of the main `README.md`.
- `decisions/`: Architecture decision records. One decision per file, numbered in order with kebab-case titles.
- `guides/`: How-to documents for recurring tasks, such as setup, deployment, and runbooks. Title each with a Title Case `#` heading, and do not repeat the Development section of `README.md`.
- `plans/`: Specs and plans for work in progress. Delete when the work lands; record any lasting choice as a decision.

## Decisions

- Record a decision when choosing between options, adding or removing a dependency or service, changing architecture, data, or APIs, or deviating from these guidelines.
- Do not rewrite accepted decisions. Supersede them with a new record and update the old status to `Superseded by 0007`.
- Use the template below.

```markdown
# 0001. <Title>

- Status: Proposed | Accepted | Superseded by 0000
- Date: <yyyy-mm-dd>

## Context

The problem and constraints.

## Decision

What was chosen and the alternatives considered.

## Consequences

Trade-offs and follow-up work.
```

## Rules

- Put each document in one place only. Product goes in `PRODUCT.md`, design in `DESIGN.md`, decisions in `docs/decisions/`, how-tos in `docs/guides/`, and everything else is linked from `AGENTS.md`.
- Update the relevant document in the same change as the code it describes.
