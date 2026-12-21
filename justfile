default:
    @just --list

build:
    bun run build

test:
    bun run test

gate:
    bun run gate

release *args:
    bun run release {{args}}

setup:
    bun scripts/setup.ts
