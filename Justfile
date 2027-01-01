environment := ""

setup:
    bun install --frozen-lockfile

start: build
    code --extensionDevelopmentPath={{ quote(justfile_directory()) }}

build:
    bun run vscode:prepublish --sourcemap

package:
    bun x vsce pack --no-dependencies --out extension.vsix

check:
    bun lint --fix && bun fmt && bun check --no-script

test:
    bun test

secure:
    uv run --script scripts/security.py
