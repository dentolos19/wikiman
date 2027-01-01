# /// script
# requires-python = ">=3.13"
# dependencies = []
# ///
"""Checks the repository for leaked secrets, vulnerable packages, unsafe workflows, and risky code.

Every repository has the same copy, which runs only the checks that apply to it.
"""

import re
import subprocess
import sys
from pathlib import Path

GITLEAKS = "ghcr.io/gitleaks/gitleaks:v8.30.1"
SEMGREP = "semgrep@1.189.0"
ZIZMOR = "zizmor@1.33.1"


def main() -> None:
    bun, uv = Path("bun.lock").exists(), Path("uv.lock").exists()
    # Like the other package checks, this only covers what the app ships.
    dotnet = output("git", "ls-files", "*.csproj", ":!**/tests/**").splitlines()

    passed = [check_secrets()]
    if bun:
        # The recipe lists the advisories to ignore, because Bun has no setting for them.
        ignored = sys.argv[1:]
        passed.append(run("bun", "audit", "--prod", "--audit-level=high", *ignored))
    if uv:
        passed.append(
            run("uv", "audit", "--frozen", "--preview-features", "audit-command")
        )
    passed += [check_dotnet(project) for project in dotnet]
    passed.append(run("uvx", ZIZMOR, "--min-severity", "high", ".github"))

    rules = ["security-audit", "owasp-top-ten"]
    rules += [
        name
        for name, used in (("typescript", bun), ("python", uv), ("csharp", dotnet))
        if used
    ]
    configs = [f"--config=p/{rule}" for rule in rules]
    passed.append(
        run(
            "uvx",
            SEMGREP,
            "scan",
            "--metrics=off",
            "--error",
            "--quiet",
            *configs,
            "--exclude=.github",
        )
    )
    sys.exit(not all(passed))


def check_secrets() -> bool:
    """Scans every commit that leads to the current one."""
    # A worktree keeps its commits in the main checkout.
    folder = output("git", "rev-parse", "--path-format=absolute", "--git-common-dir")
    volumes = [f"--volume={folder}:/repo/.git:ro"]
    options = [f"--log-opts=--full-history {output('git', 'rev-parse', 'HEAD')}"]
    for name, option in (
        (".gitleaks.toml", "--config=/repo/.gitleaks.toml"),
        (".gitleaksignore", "--gitleaks-ignore-path=/repo"),
    ):
        if Path(name).exists():
            volumes.append(f"--volume={Path(name).absolute()}:/repo/{name}:ro")
            options.append(option)
    return run(
        "docker",
        "run",
        "--rm",
        *volumes,
        GITLEAKS,
        "git",
        "/repo",
        *options,
        "--no-banner",
        "--redact",
        "-v",
    )


def check_dotnet(project: str) -> bool:
    """Fails on high and critical advisories, which `dotnet` only lists."""
    command = [
        "dotnet",
        "list",
        project,
        "package",
        "--vulnerable",
        "--include-transitive",
    ]
    result = subprocess.run(command, check=False, stdout=subprocess.PIPE, text=True)
    print(result.stdout, flush=True)
    return result.returncode == 0 and not re.search(
        r"\b(High|Critical)\b", result.stdout
    )


def run(*command: str) -> bool:
    try:
        return subprocess.run(command, check=False).returncode == 0
    except FileNotFoundError:
        print(f"`{command[0]}` is not installed.", file=sys.stderr)
        return False


def output(*command: str) -> str:
    return subprocess.run(
        command, check=True, stdout=subprocess.PIPE, text=True
    ).stdout.strip()


main()
