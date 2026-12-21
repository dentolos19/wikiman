set dotenv-load
set dotenv-filename := dotenv_file
set dotenv-override

environment := ""
dotenv_file := if environment == "" { ".env" } else { ".env." + environment }

setup: install

install:
    bun install --frozen-lockfile

start: build
    code --extensionDevelopmentPath={{ quote(justfile_directory()) }}

build:
    bun x tsc -p .

pack:
    bun x vsce pack --no-dependencies --out extension.vsix

check:
    bun x eslint . --fix && bun fmt && bun check --no-script
