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
- No comments and no docstrings in code (enforced by the ast-grep rule in `rules/no-comments.yml`, config in `sgconfig.yml`, with a marked `// exception: <reason>` as the only way out). Names and structure carry the meaning. Reasons go in `HISTORY.md`.
- Data is pointed to, never bundled. Data lives in its own home outside this repo; code references it by pointer (a path or location file). Only code ships in this repo. A default config may ship; the user's own config lives outside the repo and overrides the default.
- A change that changes user-visible behavior updates `PRODUCT.md` in the same change.
- Feature requests live in the Feature requests section of `PRODUCT.md`. Pick one up by its number, build it end to end, and mark it done there.
- Version: the version lives only in `package.json`. It moves only at release, through `scripts/release.ts` (development directive 14): `--bump minor` (`y`) when the release carries a feature, `--bump patch` (`z`) when it is only fixes. An agent never bumps `x` or names a release; the release script refuses it. Docs- or test-only changes do not bump it.
- Backup is a git commit only, and it counts only when the landing is verified: push, then read the remote HEAD back and confirm it equals the local commit. Never create `.bak` files, `backups/` folders, or archive copies in the working tree.

## Parallel workstreams

Parallel work is the default (development directive 16). Every workstream — a feature, a bug, a fix — runs in its own session, on its own branch, in its own worktree. Two workstreams sharing a tree is a defect, and so is a test run in another workstream's tree or in shared scratch.

```sh
bun run worktree <name>   # branch work/<name> + worktree ../<repo>-worktrees/<name>, from main
# work and commit inside the worktree; run bun scripts/setup.ts there first
bun run land              # from the worktree: land the branch on main
bun run land -- --register <file>   # also insert the workstream's register row into PRODUCT.md
bun run land -- --remove            # also remove the worktree and branch after landing
bun run land -- --batch work/a work/b   # from the main worktree: stack ready branches, one gate, one push
```

- Landing goes through `scripts/land.ts` only: it holds a lock in the shared git dir, rebases the branch (or, with `--batch`, stacks every listed branch) onto current `main`, fast-forwards `main`, runs the gate once on the merged result, and pushes only on green, verified by reading the remote HEAD back. A gate failure resets `main` to where it was. A rebase conflict goes back to the owning workstream — never resolve it by taking another workstream's files.
- FR numbers and version bumps are allocated at landing, never claimed mid-flight. The workstream carries its register row in a file with `FR-NNN` where the number goes; the landing step assigns the next number and inserts the row under `### Queue` in `PRODUCT.md`.
- The `.claude/settings.json` deny on direct pushes to `main` stays: the landing helper is the sanctioned path to `main`, run deliberately.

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
bun run test           # everything (gate --full): check, typecheck, ast-grep, conformance, unit, evals at once; browser suite after
bun run gate           # only what the diff vs origin/main touches (--base REF, --dry-run)
```

The gate is fast by construction (development directive 23):

- Unit test files run in one worker per core, slowest first from `work/test-timings.json`; files named `perf`/`budget` run alone after. Browser tests run `fullyParallel` on every core.
- Test servers take their port from `freePort()` (`tests/support/free-port.ts`), never a fixed or random window.
- The gate runs what the diff touches: documents only run nothing; a unit or e2e file runs that file; `evals/` runs evals; anything else, including any path no rule names, runs everything (fails closed, development directive 19). Every run prints `selection: none | partial | full`. Independent steps run concurrently; the browser suite runs after, because it builds `dist/`.
- A full run over `gate.full_seconds` in `budgets.toml` is red, named, never averaged away (directives 13, 20).
- Inside the sandbox (`SANDBOX_RUNTIME=1`) a run whose plan includes the browser suite stops at once with exit 2 and says to rerun it alone outside the sandbox, instead of failing halfway. Before the browser suite it clears `test-results/` itself, so no `rm` is chained in front of it.
- While iterating, run the one spec you changed (`bunx playwright test <name>`); run the full gate once before committing.
- `land` gates the merged tree with the landing's own diff. Ready branches land together with `--batch`; a red or conflicting batch leaves `main` where it was and names the branch to bisect.

CI (`.github/workflows/ci.yml`) runs the same setup script and the full gate. It is off by default and runs only by hand (`gh workflow run ci`).

## Enforcement

The directives in [djdk-inc/development](https://github.com/djdk-inc/development) are enforced by code wherever code can check them. `enforcement.toml` is the one map from each directive to the hook, rule, script or test that enforces it, or to the reason it is still prose. `tests/conformance/enforcement.test.ts` fails the gate when a directive has no entry, a mechanism path is missing, or a prose-only entry gives no reason.

- Claude Code hooks (`.claude/settings.json`, code in `scripts/hooks/`):
  - PreToolUse `guard.ts`: denies skipping the git hooks (`--no-verify`, `LEFTHOOK=0`, `core.hooksPath`), pushing or force-pushing `main` outside `scripts/land.ts`, edits on the `main` branch, and edits to a frozen goal checker. Its Bash rules live in `enforcement.toml` under `[[guard.bash]]`. If it cannot read its rules it denies (fails closed).
  - PostToolUse `after-edit.ts`: runs ast-grep on each edited TypeScript file; what it finds comes back to the session at once.
  - Stop `stop-gate.ts`: a turn cannot end with the gate red on the tree's diff, or with the goal named in `work/goal` red or tampered. It holds one round; a second stop is let through so a blocked session can say what it lacks.
- Goals (development directive 01): `bun scripts/goal.ts new <name> --outcome '<command>'...` writes a self-contained Python checker from `goals/check.template.py` to `~/workspace/goal-checks/<name>-<time>/`, records its sha256, and runs it to prove it red first. Besides the stated outcomes it checks the definition of done: tree clean, everything pushed, the work branch landed and deleted, and the full gate green on a fresh clone of `main`. Hold the session to it with `/goal`, and `echo <dir> > work/goal` so the Stop hook runs it too.
- Conformance suite (`tests/conformance/`): the enforcement map, the hooks' decisions, gate selection, every ast-grep rule rejecting a canary, every shipped FR named by a test or eval, every budget read by a check, one home for the version, budgets and directive map, OS-assigned ports, and a release refusing an `x` bump.

- End-to-end tests that mirror actual user behavior are the tests kept long-term. Unit tests cover non-obvious pure logic only; delete tests that restate config, constants, or library behavior.
- Evals (`evals/`) drive the built project as a user would. Expected values describe correct behavior, so known gaps stay visible in `evals/baseline.json`. A case that regresses fails CI; when a case starts passing, update the baseline in the same change.
- Every user-reported bug becomes a test or eval case that fails before the fix.
- Browser tests (`tests/e2e/`) use the real surface and real APIs; nothing is mocked, and they run offline where the project allows it.
- Test runs never share scratch: every run gets its own `work/test-tmp/<run>` directory as `TMPDIR`, created by `scripts/run-tmp.ts` (wired into `bun test` by `bunfig.toml`'s preload and into Playwright by the global setup), and removed when the run ends. Tests stage files under `TMPDIR`, never the shared system temp.
- Hostile fixtures (`tests/fixtures/hostile/`, exercised by `tests/e2e/hostile.spec.ts`) cover the media failures real surfaces hit: a file that errors twice then serves, one that errors forever, a listed file that is absent, a zero-byte file, and extreme-length text. They run out of the box; extend them when a new failure class shows up in the wild.

## Releases

Releases are cut locally, in one command. CI never publishes; it only mirrors the gate.

```sh
bun run release -- --bump patch   # fixes only
bun run release -- --bump minor   # the release carries a feature
bun run release -- --dry-run      # print the plan, change nothing
```

- `scripts/release.ts` refuses a dirty tree, a non-`main` branch, or a HEAD that differs from `origin/main`. It bumps the version in `package.json` (development directive 14: `y` for a feature, `z` for fixes; an agent never bumps `x` or names a release), builds, runs `bun run test`, zips `dist/` into `release/`, commits the bump, tags `v<x.y.z>`, pushes, and publishes the GitHub Release with `gh release create` (`--notes <file>` for notes, generated notes otherwise). The push is verified by reading the remote HEAD back, and the release by reading it back.
- `.github/workflows/ci.yml` is an optional mirror, off by default (manual runs only: `gh workflow run ci`): it re-runs the same gate. Deleting it changes nothing about how releases ship.
- Never replace a published release artifact.
