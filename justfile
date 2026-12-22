import? '.baseline/shared.just'

default:
    @just --list

setup:
    uv tool install --upgrade --keyring-provider subprocess --default-index https://oauth2accesstoken@us-west1-python.pkg.dev/djdk-inc/python/simple/ baseline
    baseline setup
    bash -c 'PATH="$PWD/.venv/bin:$PATH" bun scripts/setup.ts'

preview:
    bun run preview

contract fr:
    frsetup contract {{fr}}

eval fr:
    frsetup eval {{fr}}
