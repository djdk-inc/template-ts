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

contract fr:
    frsetup contract {{fr}}

eval fr:
    frsetup eval {{fr}}

setup:
    bun scripts/setup.ts
