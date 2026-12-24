# 0006. Wiki Recovery

- Status: Accepted
- Date: 2026-12-24

## Context

A wiki on this computer can hold pages that exist nowhere else. Closing the window at the wrong moment, or an unusual wiki, could lose them or publish something that the user never did:

- A download that stopped before the pages were written looked like a wiki whose pages were all deleted, and publishing deleted them on GitHub.
- Git overwrites ignored files without asking, and all new files when it moves to a replaced history.
- Two pages whose names differ only in capital letters share one file on macOS and Windows, so one overwrote the other.
- After a forced push, removed pages looked like new ones and were published again.

## Decision

- Treat a wiki as downloaded only once `.git/index` exists. Download into a temporary folder and rename it into place, and rename a folder before deleting it.
- Look for new files that Git would overwrite before moving to newer pages, and stop if there are any. List ignored pages like others.
- Refuse to download, update, or publish while two names are the same on this computer. Hiding both pages was considered, but it needs Git settings that differ between versions.
- Find where local work started with `git merge-base --fork-point`, which also works after a forced push, and move unpublished changes on top of the new history. The commits from before stay in `refs/wikiman/`, so Git does not clean them up.
- Leave Git's lock alone until the user chooses to remove it, since another window can still be using it.

## Consequences

- A wiki with two such pages cannot be opened on macOS or Windows until one is renamed on GitHub.
- Pages that a forced push removed also disappear from this computer. They can only be recovered with Git.
- Commits in `refs/wikiman/` take up space until the wiki is removed or downloaded again.
