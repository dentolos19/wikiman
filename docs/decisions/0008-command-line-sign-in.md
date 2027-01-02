# 0008. Command Line Sign-In

- Status: Accepted
- Date: 2027-01-02

## Context

Wikiman only knew GitHub, and used VS Code's sign-in for it. VS Code has none for GitLab, so each new host would need its own sign-in, with tokens for Wikiman to store.

Developers on these hosts often have their command line tool, which is already signed in. `gh` and `glab` both answer `auth git-credential get`, the request that Git itself uses, and both can call their host's API.

## Decision

- Borrow the sign-in of `gh` and `glab`. Ask for it each time it is needed, since they refresh it, and pass it to Git as before. It only applies to the domain of the wiki.
- List repositories with `gh api` and `glab api`. Removed Octokit.
- Removed VS Code's GitHub sign-in. Keeping it next to `gh` would have been two ways to do the same thing.
- Show the command to sign in instead of running it. VS Code asks to trust the workspace before it opens a terminal, and a wiki should stay untrusted.
- Name a wiki on GitLab after its domain and path, such as `gitlab.com/group/project`, and keep it in `<domain>/<group>+<project>`. Names on GitHub stay `owner/repository`, so wikis from earlier versions still open.

Confluence has no Git repository to download, and the wikis of Azure DevOps keep their order in hidden files, so both are left for later.

## Consequences

- GitHub users need to install `gh` and sign in to it once. Without it, Git still uses its own saved password, but no repositories are listed.
- The tools have to be on the path of VS Code, and on the remote computer when one is used.
- Names can't hold a port or a subfolder, so a GitLab that needs one can't be opened.
- `glab` checks every GitLab it knows before it lists them, so one that is out of reach delays the others.
