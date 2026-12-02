# Project instructions

This file is the agent brief for this repo. It holds the actual rules.
`CLAUDE.md` is a one-line shim pointing here; never put real content in it.

## What this project is

<One paragraph: what the project does, who it is for, and where it runs.
The product truth lives in `PRODUCT.md`; the reasons behind the code live
in `HISTORY.md`.>

## Rules

- Read `PRODUCT.md` and `HISTORY.md` before changing behavior.
- TypeScript only for JS-ecosystem code; never raw JavaScript if it can be helped. The runtime and tooling is Bun (`bun install`, `bun run …`, `bun test`); lockfile `bun.lock`.
- Code lives in `src/`, split by language: `src/ts/`, `src/python/`, and so on. `src/` holds code only — config, data, and tests live in their own top-level folders.
- No comments and no docstrings in code. Names and structure carry the meaning. Reasons go in `HISTORY.md`.
- Data is pointed to, never bundled. Data lives in its own home outside this repo; code references it by pointer (a path or location file). Only code ships in this repo. A default config may ship; the user's own config lives outside the repo and overrides the default.
- A change that changes user-visible behavior updates `PRODUCT.md` in the same change.
- Feature requests live in the Feature requests section of `PRODUCT.md`. Pick one up by its number, build it end to end, and mark it done there.
- Version: the version lives only in `package.json`. Bump it on every distributable build — patch fixes, minor features, major breaks. Docs- or test-only changes do not bump it.
- Backup is a git commit only, and it counts only when the landing is verified: push, then read the remote HEAD back and confirm it equals the local commit. Never create `.bak` files, `backups/` folders, or archive copies in the working tree.

## Testing

`bun run test` is the gate. Done means it passes.

```sh
bun install
bunx playwright install chromium
bun run test   # check, typecheck, unit, evals, browser suite, in order
```

- End-to-end tests that mirror actual user behavior are the tests kept long-term. Unit tests cover non-obvious pure logic only; delete tests that restate config, constants, or library behavior.
- Evals (`evals/`) drive the built project as a user would. Expected values describe correct behavior, so known gaps stay visible in `evals/baseline.json`. A case that regresses fails CI; when a case starts passing, update the baseline in the same change.
- Every user-reported bug becomes a test or eval case that fails before the fix.
- Browser tests (`tests/e2e/`) use the real surface and real APIs; nothing is mocked, and they run offline where the project allows it.

## Releases

- Build, run `bun run test`, and confirm the version bump before publishing.
- Publish from `main` only with a verified landing: the pushed commit's remote HEAD read back equal to local.
- Never replace a published release artifact.
