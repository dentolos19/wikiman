environment := ""

setup:
    bun install --frozen-lockfile

start: build
    code --extensionDevelopmentPath={{ quote(justfile_directory()) }}

build *args="--sourcemap":
    bun x esbuild src/extension.ts --bundle --outfile=out/extension.js --format=cjs --platform=node --external:vscode {{ args }}

install: package
    code --install-extension wikiman.vsix

package: (build "--minify")
    bun x vsce pack --no-dependencies --out wikiman.vsix

check:
    bun lint --fix && bun fmt && bun check --no-script

test:
    bun test

secure:
    uv run --script scripts/security.py
