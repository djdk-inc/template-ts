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
git push origin HEAD      # the pre-push gate runs; a pushed, green branch is ready to land (no -u: the sandbox refuses .git/config writes)
land work/<name> [work/<other> ...]   # the shared land: the only way main moves
```

- `main` moves only through the shared `land <branch...>` ([djdk-inc/development](https://github.com/djdk-inc/development), the owner's private toolchain; optional, directive 25). It holds a lock in the shared git dir, cherry-picks the listed branches onto `origin/main` in a scratch worktree, runs this repo's pre-push hook on the combined tree, ejects a conflicting or red branch and lands the rest, and fast-forwards `main` only when green, verified by reading the remote HEAD back. A conflict goes back to the owning workstream — never resolve it by taking another workstream's files.
- `scripts/land.ts` (`bun run land`) is superseded by the shared `land` and says so when run.
- FR numbers and version bumps are allocated at landing, never claimed mid-flight. The workstream carries its register row in a file with `FR-NNN` where the number goes. The shared `land` does not allocate FR numbers yet; until it does, the superseded `bun run land -- --register <file>` assigns the next number and inserts the row under `### Queue` in `PRODUCT.md`.
- The guard's deny on direct and force pushes to `main` stays: `land` is the only path to `main`.

## Environment

A Claude Code session here runs with no permission prompts. That holds when:

- `.claude/settings.json` is committed. It allows the toolchain hosts and local port binding; its PreToolUse guard denies pushes to `main` and skipping the gate. It runs `gh` and the browser commands (`bun run test`, `bun run test:e2e`, `bun run evals`, `bunx playwright`) outside the sandbox, covered by allow rules so they never prompt. Chromium can't start inside the macOS sandbox, which denies its Mach service registration.
- Measured 2026-12-02 (Claude Code 2.1.331, headless, auto mode): the repo's `excludedCommands` did not take effect; `bun run test` still ran sandboxed. Auto mode also drops broad allow rules such as `Bash(bunx *)` and lets its classifier decide. What runs without a prompt is the browser command alone, run outside the sandbox: `bun run test`, `bun run test:e2e`, `bunx playwright test <spec>`. Chained with `rm -rf`, the same command was denied. Never chain, pipe or redirect a browser command: the gate already logs and summarizes.
- `.worktreeinclude` copies the gitignored `.claude/settings.local.json` into every worktree Claude Code creates, so a session that moves into a worktree keeps its local settings.
- The SessionStart hooks have run `bun scripts/setup.ts --git-hooks` (every session: `core.hooksPath=.githooks`) and `bun scripts/setup.ts` (startup: the git hook, `bun.lock`, and Chromium when missing).
- The one-time host steps in README are done.

## Gate

There is no CI (development directive 25). The pre-push hook is the merge gate.

- `git push` runs `.githooks/pre-push`, the shared wrapper (the same in every repo), which runs `.githooks/gate` → `.githooks/check` → `bun scripts/gate.ts --pre-push`: setup (`bun install --frozen-lockfile`, Chromium), then check, typecheck, ast-grep, conformance, unit, evals and the browser suite, all in parallel, each test runner on every core. It selects by the diff against the remote sha git passes on stdin (`origin/main` for a new branch) and prints `selection: none | partial | full`.
- The wrapper passes a push of only deletes, notes or tags without gating. A green push of a clean HEAD writes the gate record `<git common dir>/land/gate/<sha>` that `land --auto` reads.
- Never skip it. `--no-verify`, `LEFTHOOK=0`, any `core.hooksPath` override, force pushes and direct pushes to `main` are denied by the PreToolUse guard (`[[guard.bash]]` in `enforcement.toml`). A SessionStart hook sets `core.hooksPath=.githooks` in every clone and worktree.
- `main` moves only through the shared `land <branch...>`, which runs this same hook on the combined tree.
- A pushed, green branch is ready to land.
- Inside the macOS sandbox Chromium cannot start, so a sandboxed push prints `SKIP  e2e` with the reason and gates everything else; a push or `land` outside the sandbox runs the browser suite.
- `.github/workflows/ci.yml` is a manual mirror (`workflow_dispatch` only).

## Testing

The pre-push gate is the gate; `bun run test` is its full run. Done means it passes.

```sh
bun scripts/setup.ts   # git hook, dependencies from bun.lock, Chromium if missing
just build | just test | just release [--bump patch|minor]   # the front door (directive 49): each recipe is one call into bun; `just --list`
bun run test           # everything (gate --full): check, typecheck, ast-grep, conformance, unit, evals and the browser suite at once
bun run gate           # only what the diff vs origin/main touches (--base REF, --dry-run)
.githooks/check --base origin/main   # exactly what git push runs: setup, then the diff-selected gate
```

The gate is fast by construction (development directive 23):

- Unit and conformance test files run in one worker per core, unit slowest first from `work/test-timings.json`; unit files named `perf`/`budget` run alone after, because a timing measured beside other work is noise. Browser tests run `fullyParallel` on every core.
- Test servers take their port from `freePort()` (`tests/support/free-port.ts`), never a fixed or random window.
- The gate runs what the diff touches: documents only run the identity scan alone; a unit or e2e file runs that file; `evals/` runs evals; anything else, including any path no rule names, runs everything (fails closed, development directive 19). Every run prints `selection: documents | partial | full`.
- Every run scans every changed file and `work/gate/commits.txt` (author, committer and message of each pushed commit) with semgrep's identity rules in `tools/semgrep.yml` (development directive 15): no personal email address or home path, documents included (`tests/conformance/owner-identity.test.ts`). semgrep runs pinned through `uvx`, so the gate needs `uv` on PATH; without it the step is red. The owner's own name, address and private project names live in `~/.config/semgrep/owner.yml`, outside every repo; the gate adds it when present and prints `skipped: owner rules` when not. Commit with a GitHub noreply address, or the push is red. Every step runs concurrently; the browser suite builds `dist/` inside its own step, because nothing else reads `dist/`.
- A full run over `gate.full_seconds` in `budgets.toml` is red, named, never averaged away (directives 13, 20).
- Inside the sandbox (`SANDBOX_RUNTIME=1`) a manual run whose plan includes the browser suite stops at once with exit 2 and says to rerun it alone outside the sandbox, instead of failing halfway; the pre-push run skips only the browser suite, by name. Before the browser suite the gate clears `test-results/` itself, so no `rm` is chained in front of it.
- While iterating, run the one spec you changed (`bunx playwright test <name>`); run the full gate once before committing.
- `land` gates the combined tree with the landing's own diff (base: `origin/main`). Ready branches land together; a red or conflicting branch is ejected and the rest land.

## Enforcement

The directives in [djdk-inc/development](https://github.com/djdk-inc/development) (the owner's private toolchain; optional) are enforced by code wherever code can check them. `enforcement.toml` is the one map from each directive to the hook, rule, script or test that enforces it, or to the reason it is still prose. `tests/conformance/enforcement.test.ts` fails the gate when a directive has no entry, a mechanism path is missing, or a prose-only entry gives no reason.

- Claude Code hooks (`.claude/settings.json`, code in `scripts/hooks/`):
  - Every hook runs from the git root of the session's cwd, else `CLAUDE_PROJECT_DIR`; a hook that finds its script in neither prints one line saying where it looked, and the guard then denies the call.
  - PreToolUse `guard.ts`: denies skipping the git hooks (`--no-verify`, `LEFTHOOK=0`, any `core.hooksPath`), any force push, pushing `main` (it moves only through `land`), edits on the `main` branch, and edits to a frozen goal checker. Its Bash rules live in `enforcement.toml` under `[[guard.bash]]`. If it cannot read its rules it denies (fails closed).
  - PostToolUse `after-edit.ts`: runs ast-grep on each edited TypeScript file; what it finds comes back to the session at once.
  - Stop `stop-gate.ts`: a turn cannot end with the gate red on the tree's diff, or with the goal named in `work/goal` red or tampered. It holds one round; a second stop is let through so a blocked session can say what it lacks.
  - Stop and PreToolUse (AskUserQuestion) `dev-tools.ts hook stop|ask`, which runs the shared `autonomy hook stop|ask` when `autonomy` is installed (development directive 26). A turn that ends asking approval for work already requested is held once. So is a question answered in development's `autonomy/decisions.toml`. A question that offers a "(Recommended)" option is answered with it. Only a line with autonomy's owner marker reaches the owner. SessionStart `dev-tools.ts install` installs `land` and `autonomy`, pinned to one development commit, only with `TEMPLATE_DEV_TOOLS=1`. Without the tools or the opt-in each hook prints a `dev tools skipped:` line and exits 0.
- Goals (development directive 01): `bun scripts/goal.ts new <name> --outcome '<command>'...` writes a self-contained Python checker from `goals/check.template.py` to `~/workspace/goal-checks/<name>-<time>/`, records its sha256, and runs it to prove it red first. Besides the stated outcomes it checks the definition of done: tree clean, everything pushed, the work branch landed and deleted, and the full gate green on a fresh clone of `main`. Hold the session to it with `/goal`, and `echo <dir> > work/goal` so the Stop hook runs it too.
- Conformance suite (`tests/conformance/`): the enforcement map, the hooks' decisions, gate selection, every ast-grep rule rejecting a canary, every shipped FR named by a test or eval, every budget read by a check, one home for the version, budgets and directive map, OS-assigned ports, and a release refusing an `x` bump.

- End-to-end tests that mirror actual user behavior are the tests kept long-term. Unit tests cover non-obvious pure logic only; delete tests that restate config, constants, or library behavior.
- Evals (`evals/`) drive the built project as a user would. Expected values describe correct behavior, so known gaps stay visible in `evals/baseline.json`. A case that regresses fails the gate; when a case starts passing, update the baseline in the same change.
- Every user-reported bug becomes a test or eval case that fails before the fix.
- Browser tests (`tests/e2e/`) use the real surface and real APIs; nothing is mocked, and they run offline where the project allows it.
- Test runs never share scratch: every run gets its own `work/test-tmp/<run>` directory as `TMPDIR`, created by `scripts/run-tmp.ts` (wired into `bun test` by `bunfig.toml`'s preload and into Playwright by the global setup), and removed when the run ends. Tests stage files under `TMPDIR`, never the shared system temp.
- Hostile fixtures (`tests/fixtures/hostile/`, exercised by `tests/e2e/hostile.spec.ts`) cover the media failures real surfaces hit: a file that errors twice then serves, one that errors forever, a listed file that is absent, a zero-byte file, and extreme-length text. They run out of the box; extend them when a new failure class shows up in the wild.

## Releases

Releases are cut locally, in one command. There is no CI.

```sh
bun run release -- --bump patch   # fixes only
bun run release -- --bump minor   # the release carries a feature
bun run release -- --dry-run      # print the plan, change nothing
```

- `scripts/release.ts` refuses a dirty tree, a non-`main` branch, or a HEAD that differs from `origin/main`. It bumps the version in `package.json` (development directive 14: `y` for a feature, `z` for fixes; an agent never bumps `x` or names a release), builds, runs `bun run test`, zips `dist/` into `release/`, commits the bump, tags `v<x.y.z>`, pushes, and publishes the GitHub Release with `gh release create` (`--notes <file>` for notes, generated notes otherwise). The push is verified by reading the remote HEAD back, and the release by reading it back.
- The release push goes through the same pre-push gate.
- `.github/workflows/ci.yml` is a manual mirror (`workflow_dispatch` only: `gh workflow run ci`) of `.githooks/check --full`. Deleting it changes nothing about how releases ship.
- Never replace a published release artifact.
