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

## Environment

A Claude Code session here runs with no permission prompts. That holds when:

- `.claude/settings.json` is committed. It allows the toolchain hosts and local port binding, and denies pushes to `main`. It runs `gh` and the browser commands (`bun run test`, `bun run test:e2e`, `bun run evals`, `bunx playwright`) outside the sandbox, covered by allow rules so they never prompt. Chromium can't start inside the macOS sandbox, which denies its Mach service registration.
- Measured 2026-12-02 (Claude Code 2.1.331, headless, auto mode): the repo's `excludedCommands` did not take effect; `bun run test` still ran sandboxed. Auto mode also drops broad allow rules such as `Bash(bunx *)` and lets its classifier decide. What runs without a prompt is the browser command alone, run outside the sandbox: `bun run test`, `bun run test:e2e`, `bunx playwright test <spec>`. Chained with `rm -rf`, the same command was denied. Never chain, pipe or redirect a browser command: the gate already logs and summarizes.
- `.worktreeinclude` copies the gitignored `.claude/settings.local.json` into every worktree Claude Code creates, so a session that moves into a worktree keeps its local settings.
- The SessionStart hook has run `bun scripts/setup.ts`, which installs `bun.lock` and Chromium when missing.
- The one-time host steps in README are done.

## Testing

`bun run test` is the gate. Done means it passes.

```sh
bun scripts/setup.ts   # dependencies from bun.lock, Chromium if missing
bun run test           # check, typecheck, unit, evals, browser suite, in order
```

- `bun run test` (`scripts/gate.ts`) prints one line per step and writes every step's full output to `work/gate.log`. On a failure it prints the failing step's last lines and stops. It clears `test-results/` itself.
- Inside the sandbox the gate stops at once with exit 2 and says to rerun it alone outside the sandbox, instead of failing halfway in the browser suite.
- While iterating, run the one spec you changed (`bunx playwright test <name>`); run the full gate once before committing.

CI (`.github/workflows/ci.yml`) runs the same setup script and gate.

- End-to-end tests that mirror actual user behavior are the tests kept long-term. Unit tests cover non-obvious pure logic only; delete tests that restate config, constants, or library behavior.
- Evals (`evals/`) drive the built project as a user would. Expected values describe correct behavior, so known gaps stay visible in `evals/baseline.json`. A case that regresses fails CI; when a case starts passing, update the baseline in the same change.
- Every user-reported bug becomes a test or eval case that fails before the fix.
- Browser tests (`tests/e2e/`) use the real surface and real APIs; nothing is mocked, and they run offline where the project allows it.

## Releases

- Build, run `bun run test`, and confirm the version bump before publishing.
- Publish from `main` only with a verified landing: the pushed commit's remote HEAD read back equal to local.
- Never replace a published release artifact.
