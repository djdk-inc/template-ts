# Project instructions

The agent brief for this repo. Rules that code can check live in code; this file keeps only the rest. `enforcement.toml` maps each development directive ([djdk-inc/development](https://github.com/djdk-inc/development), the owner's private rules, prose only; optional) to its check, or to the reason it is still prose. The reasons behind the code live in `HISTORY.md`.

## What this project is

<One paragraph: what the project does, who it is for, and where it runs. The product truth lives in `PRODUCT.md`.>

## Prose rules

- Read `PRODUCT.md` and `HISTORY.md` before changing behavior.
- Names and structure carry the meaning. A reason that would have been a comment goes in `HISTORY.md`.
- A default config may ship; the user's own config lives outside the repo and overrides it.
- A merge conflict goes back to the workstream that owns it; never resolve it by taking another workstream's files.
- Keep end-to-end tests that drive the project as a user does. A unit test covers non-obvious pure logic only; delete tests that restate config, constants or library behavior.
- A feature request is an outcome: word it as the state the user ends in ("When <trigger>, <who> ends up with <result>"), never as work or code. Tag it with the user workflow it belongs to, and keep that workflow's diagram in `PRODUCT.md` → User workflows current: steps tagged with their FRs, edges labeled with the data they carry, so anyone can see how the journey starts, ends, and reaches each outcome.
- Every user-reported bug becomes a test or eval case that fails before the fix.
- Tests assert ground truth: exit codes, shas, refs, paths, files, parsed values and side effects. Never a phrase of a message, log or description; a message is for its reader.
- Delete `tests/e2e/hostile.spec.ts` and `tests/fixtures/hostile/` if the project has no rendered surface.
- Never replace a published release artifact.
- No orphaned or standalone processes: the project runs as one root app that starts and owns every worker, and a scheduler (launchd, cron) starts only that root app, so permissions flow down one hierarchy (development directive 32).
- The Mac is scarce: development, testing, feature updates and FRs run in cloud sessions by default, the Mac only for steps that can't (login walls, phone or Mobilerun, Mac apps); one FR, one branch, one session: an FR that depends on another waits for it through `Depends:` and then runs in its own session (development directive 33).
- Fan out from day one: each FR is its own cloud session. The project lead writes the fan-out manifest at kickoff and at every split, one FR per entry, `fanout manifest validate` green, to `/mnt/project-files/fanout/<repo>.json`, marks its own entry `lead` and keeps working it; the coordinator starts the rest. It never starts or messages other sessions itself (development directive 41, skill `fanout`).
- A job that drives Chrome on the Mac, the Pixel or the Mac's screen holds its device lease for the whole run (`lease run <device> --holder <name> --purpose <what> -- <command>`); plain compute is never queued (development directive 42).
- Mac work is pulled, never messaged: from a cloud session, `macjob enqueue` commits the job to your own branch and `macjob wait <id>` reads the answer; the Mac worker runs only commands this repo's `macjobs.toml` names on main (development directive 43, skill `fanout`).
- One FR per branch: a branch builds one FR, never a stack of FRs, and lands on its own after its own clean room as soon as it is built; a new FR carries no `Group:` line. A session holding more than one FR splits them, one branch per FR from main, and reports one line per FR, `SPLIT <FR>: <branch>` (development directive 44).
- The persistent coordinator owns the loop and the registry: it sweeps every project hourly, restarts or splits stalled sessions and lands finished work. A session registers its FR when it starts and reports it when it ends, and never holds the only record of an FR; `PRODUCT.md` stays the source of truth for FR status (development directive 45).

- Before an FR's cleanup deletes anything, run `bun scripts/fr-run.ts cleanup`; it prints the `FR-RUN` lines (PRODUCT tree, intermediates) that the FR30 eval reads from the session transcript. `scripts/setup.ts` prints the `FR-RUN start` line on a `work/fr-` branch.

## A run's decisions and setup

- `run-policy.toml` pre-answers a run's decisions: land on green without asking, take the default at a fork, and what is denied. Follow it; do not ask what it already answers.
- Before an FR's run, `just contract FR<n>` (no model call) prints the run's `/goal` line only when everything the run needs is there; `just eval FR<n>` is what that goal waits for. An FR folder holds `FR_<n>_CONTRACT.toml` and `FR_<n>_SETUP_EVAL.py` beside its outcome eval (frsetup, in template-py's `devtools/README.md`).

## Apps are web apps

- An app we build is a web app, built in the cloud and hosted ephemerally. A Mac app only when the owner asks for one: it needs the phone, a login, or is meant for the owner's Mac.
- Every pushed branch gets a throwaway HTTPS preview on Cloudflare Pages behind Cloudflare Access, which mails the owner a one-time code (`scripts/preview.ts`, `just preview`). It runs after a green pre-push gate and says `SKIP` until the three secrets exist: `cloudflare-api-token`, `cloudflare-account-id` and `cloudflare-access-email` in the Secret Manager project `preview.secretProject` names in `package.json`. It never deploys without Access, and removes a preview that answers without it.
- Keep the app static and do the work in the browser where it can be done there; `public/` is served as is, and Pages refuses a file over 25 MiB.

## Checked rules

What each check enforces is in its failure message.

- Toolchain and settings come from the `baseline` package, never from this repo: `just setup` installs it and writes `.claude/settings.json`, `lefthook.toml`, `budgets.toml`, `uv.toml`, the shared recipes and the bun, gitleaks, lefthook, just and ast-grep binaries, all untracked. The repo holds `baseline.toml` and `baseline.local.toml` (its own gate steps, tighter budgets, extra deny rules).
- Gate: `git push` runs `baseline hook pre-push`; it runs `scripts/gate` (this repo's steps) beside the shared ones, everything unless the push is documents only. `just test` runs everything, and a full run over `gate.full_seconds` is red. There is no CI: `ci.yml` is kept disabled (`tests/conformance/no-ci.test.ts`).
- `main` moves only through the shared `land <branch...>`: the pre-push hook refuses a push to `main` from anywhere but land's scratch tree (`goals/land.md`).
- Tree rules (`scripts/check.ts`, tests in `tests/conformance/tree-rules.test.ts`): TypeScript only, on Bun; `src/ts/` holds code only; one config home (`package.json`, `baseline.local.toml`, `biome.json`); config is TOML; data is pointed to, never bundled (`repo.max_file_bytes` in `budgets.toml`); no backup copies; `CLAUDE.md` is the one line `@AGENTS.md`; a derived project has no `<Placeholder>` left; no comments in TOML.
- Same-change rules (`scripts/check.ts --diff`, run by the gate on the pushed range): `src/` changes carry `PRODUCT.md` or `HISTORY.md`; new `scripts/` and `rules/` files carry `HISTORY.md`; a docs- or test-only change never bumps the version.
- Code rules: Biome lint and format, `tsc` strict, and ast-grep, which bans comments in TypeScript and `console.debug` (`rules/`; the Bash and YAML rules are the shared package's). Every rule in `rules/` has a canary in `tests/conformance/canaries.test.ts`.
- Every JavaScript tool comes from `bun.lock`: scripts call it as `bunx --no-install <tool>` (`tests/conformance/locked-tools.test.ts`). The settings deny typing `bunx` in a session; use `bun run <script>` or a `just` recipe.
- Feature requests: one format (development directive 46), in `PRODUCT/FR-<n>/`; see PRODUCT.md. A `done` FR in PRODUCT.md is named by a test or eval (`tests/conformance/fr-coverage.test.ts`).
- Traces (`src/ts/traces/`, PRODUCT.md FR-1, development directive 38): every command runs through `run` and reads, calls and reads the clock only through its recorder; register it in `traces.commands` in `package.json`. Raise an FR's `**Version:**` when its behaviour changes on purpose. `bun run traces replay` shadow-runs a sample. Guide: `docs/traces.md`.
- Evals (`evals/run.ts`): a regression, a failure, or a newly passing case missing from `evals/baseline.json` fails the gate.
- Tests: each run gets its own `work/test-tmp/<run>` as `TMPDIR` (`scripts/run-tmp.ts`); servers take their port from `freePort()` (`tests/conformance/ports.test.ts`). Browser tests (`tests/e2e/`) use the real surface; nothing is mocked. Hostile media fixtures live in `tests/fixtures/hostile/`.
- Budgets come from the shared package; `baseline.local.toml` may only tighten them.
- Versions live only in `package.json` and move only at release (`scripts/release.ts`; `x` is the owner's).
- No Claude Code hooks: the generated `.claude/settings.json` holds permissions and sandbox only.

## Workflow

```sh
bun run worktree <name>                  # branch work/<name> + worktree ../<repo>-worktrees/<name>
just setup                               # in every new clone or worktree: shared settings and tools, dependencies, Chromium, hooks
just build | just test | just release [--bump patch|minor]   # the front door (directive 49); `just --list`
just test                                # everything; `just gate` what the diff needs
git push -u origin HEAD                  # the pre-push gate runs; a green push is ready to land
land work/a work/b                       # gate the stacked branches, fast-forward main (optional toolchain)
bun scripts/goal.ts new <name> --outcome '<command>'         # a frozen goal checker (directive 01)
bun run release -- --bump patch|minor [--dry-run]            # from the trunk; lands release/vX.Y.Z through land, then tags
```

- Every workstream runs in its own session, branch and worktree (development directive 16).
- `goals/` holds outcomes as tests: `<name>.md` states the outcome and its `/goal` line, `<name>.ts` checks it against real state. First: `goals/land.md`.
- Never skip the gate: no `--no-verify`, `LEFTHOOK=0`, `core.hooksPath` override or force push.
- In the macOS sandbox Chromium cannot start, so a sandboxed push prints `SKIP  e2e` and a push or `land` outside it runs the browser suite.
