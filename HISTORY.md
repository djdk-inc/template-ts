# History

Why this project's code is the way it is. The code has no comments; the reasons live here.

<!--
HOW TO USE THIS FILE
- One section per area of the code, named for the decision, not the date.
- Each section starts with the files it covers, then the reasons: what was tried,
  what broke, and why the current shape won.
- Add a section in the same change that makes a non-obvious decision.
- Facts only: no release notes, no test reports — those live elsewhere.
-->

## <Area or decision>

`<path/to/file>`, `<path/to/other-file>`

- <The decision, and the reason for it.>
- <What the alternative was, and what it cost or broke.>

## Isolated parallel execution

`scripts/worktree.ts`, `scripts/land.ts`

- Development directive 16, written after a day of parallel work in another project ran in one shared tree (2026-12-03): a PRODUCT.md register row was clobbered, a merge-conflict marker was committed, FR numbers collided, agents staged each other's files, and one workstream's uncommitted changes broke another's test runs.
- Each workstream gets its own session, branch (`work/<name>`), and worktree (`../<repo>-worktrees/<name>`). Landing is one sequential step: lock, rebase onto `main`, fast-forward, gate once on the merged result, push only on green. FR numbers are allocated by the landing step from an `FR-NNN` placeholder, so a number exists exactly once.

## Local releases

`scripts/release.ts`, `.github/workflows/ci.yml`

- A release path that depends on a single external CI is a single point of failure: on 2026-12-03 a GitHub billing flag froze a full day of finished work in another project at the old build. Releases are therefore cut locally — bump, build, gate, tag, push, `gh release create` — and CI is kept only as a mirror that re-runs the gate.

## Per-run test scratch and hostile fixtures

`scripts/run-tmp.ts`, `scripts/test-preload.ts`, `scripts/test-global-setup.ts`, `scripts/test-global-teardown.ts`, `bunfig.toml`, `tests/fixtures/hostile/media.ts`, `tests/e2e/hostile.spec.ts`

- The same 2026-12-03 run filled the shared 512 MB `/tmp` until test failures were disk failures, not code failures. Every test run now gets its own `work/test-tmp/<run>` as `TMPDIR`, removed when the run ends.
- The hostile fixtures exist because the day's visible defects (blank tiles, overlapping cards) passed every structural test: the tests asserted boxes, never that media paints or fails the way real media fails. The fixtures serve media that errors twice then serves, errors forever, is listed but absent, and is zero bytes, plus extreme-length text, so a fresh project exercises those paths out of the box.

## Zero-prompt environment

`.claude/settings.json`, `scripts/setup.ts`, `tests/e2e/smoke.spec.ts`, `.github/workflows/ci.yml`

- The goal is that an agent session finishes requested work with no permission prompts. Every choice below comes from running the gate inside Claude Code's macOS sandbox (2026-12-02).
- Chromium can't launch in the sandbox: `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer: Permission denied`. No sandbox setting grants Mach service registration. The browser commands are therefore in `sandbox.excludedCommands`, and `Bash(bun *)`/`Bash(bunx *)` allow rules keep them from prompting. They run the repo's own code, which the sandbox doesn't protect against anyway.
- Binding a local port fails in the sandbox (`EPERM`) without `network.allowLocalBinding`. Browser tests serve fixtures from `127.0.0.1`.
- `bun install` writes `~/.bun/install/cache`, which the sandbox denies (EPERM) once a package isn't cached yet, so it is in `sandbox.filesystem.allowWrite`.
- Playwright downloads browsers from `cdn.playwright.dev` and `playwright.download.prss.microsoft.com`. Both are allowed, so `scripts/setup.ts` works wherever it runs.
- `gh` fails certificate checks inside the sandbox (`x509: OSStatus -26276`: Go verifies TLS through the keychain, which the sandbox blocks), so it runs outside it.
- The smoke test opens a real page from a local server. It fails inside the sandbox and passes outside, so it proves the environment, not just the build.
- A dev container was considered as the alternative. Docker builds and runs work from inside the sandbox through the colima socket with the legacy builder, since the daemon does the network I/O. BuildKit fails writing `~/.docker/buildx`, and client-side registry calls fail the same TLS check. It remains the choice for headless runs on a machine without these settings, but it costs a multi-GB image and a VM per machine.
- CI had no workflow. It now runs `scripts/setup.ts` and `bun run test`, with SHA-pinned actions, a read-only token and no persisted credentials.

## Directive enforcement

`enforcement.toml`, `budgets.toml`, `sgconfig.yml`, `rules/`, `scripts/gate.ts`, `scripts/goal.ts`, `goals/check.template.py`, `scripts/hooks/`, `tests/conformance/`, `.github/workflows/ci.yml`, `.claude/settings.json`

- The directives were prose the template mostly followed but did not check: "no comments" had no rule for TypeScript, AGENTS.md told agents to bump the major version (against directive 14), and nothing failed when a directive had no enforcement at all. Development directive 03 says prose graduates to code once it is checkable; `enforcement.toml` makes that graduation visible and the conformance suite makes a missing mapping a red gate.
- The gate's selection now fails closed (directive 19). Before, a path outside the app-source pattern (a workflow, `.claude/settings.json`, a new kind of file) ran only the check, so it could land without the suite; now any path no rule names runs everything. `--full` also skipped the typecheck when the tree had no diff, which is exactly the state `main` is released from; the full gate now always runs it, as directive 23 requires.
- The hooks live in the project, not in the owner's cross-project tooling, because they call this project's own gate and rules; that tooling keeps the cross-project loops. The guard fails closed: a guard that cannot read its rules denies the call instead of letting it through.
- Goal checkers are Python (directive 01 names a frozen Python checker) and self-contained, with their configuration embedded, so freezing the file freezes everything it checks.
- ast-grep comes from npm (`@ast-grep/cli`) so it installs with `bun install` like every other tool; its postinstall is not trusted, so it resolves its platform binary at run time.

## No CI: the pre-push hook is the merge gate

`.githooks/pre-push`, `.githooks/gate`, `.githooks/check`, `scripts/gate.ts`, `scripts/setup.ts`, `enforcement.toml`, `.claude/settings.json`, `.github/workflows/ci.yml`, `scripts/land.ts`

- Development directive 25 (2026-12-06): there is one environment and every tool runs on the owner's machine or a session VM, so a remote CI run repeats a check the pusher already ran. The gate moved into a committed git `pre-push` hook, and `main` moves only through the shared `land`, which runs that hook on the combined tree.
- `.githooks/` with `core.hooksPath`, not lefthook: the template never shipped a lefthook config or dependency, and a two-file shell hook needs no install step beyond one `git config`, which `scripts/setup.ts` makes idempotently (about 40 ms when already set, so it runs on every SessionStart).
- The hook takes its diff base from the remote sha git passes on stdin, so a branch's second push gates only what changed since its first, and `land` (which passes `origin/main` as the remote sha) gates the whole combined change. An all-zeros sha (a new branch) or none falls back to `origin/<default>`; pushing several refs with different bases runs the full gate.
- The hook never refuses a push to `main`: `land` runs it with `main`'s ref. Direct pushes to `main` are refused one layer up, by the PreToolUse guard.
- The browser suite now runs beside the other steps instead of after them. It ran last only because it builds `dist/`, and nothing else reads `dist/`.
- `.githooks/pre-push` is the shared wrapper from directive 25, byte-identical in every repo; this repo's selection moved to `.githooks/gate`, which it runs. The wrapper passes a push of only deletes, notes or tags without gating and, on green over a clean HEAD, writes `<git common dir>/land/gate/<sha>`, the record `land --auto` reads.
- Inside the Claude Code sandbox Chromium aborts on `bootstrap_check_in ... Permission denied`, and agents push from inside the sandbox. A sandboxed pre-push run therefore skips the browser suite by name and gates the rest; a manual `bun run test` there still stops with exit 2, so a person or agent asking for the full suite is told to rerun it outside.
- The deny rules for skipping the gate live only in `enforcement.toml`'s `[[guard.bash]]`, read by the PreToolUse guard; `.claude/settings.json` no longer repeats the `main` push rules, so there is one list to keep right.
- `scripts/land.ts` stays for its `--register` FR allocation, which the shared `land` lacks, and prints that it is superseded.
- The Claude Code sandbox refuses writes to any `.git/config` or `.git/hooks` under the project, so a test that `git init`s a scratch repo inside `work/test-tmp/` fails there, and git then silently answers from the enclosing repo. Such repos go in `outsideTmp()` (`scripts/run-tmp.ts`: the session's own `TMPDIR`, recorded before the run's scratch replaces it), and the test removes them; a failed `git init` throws instead of falling through.

## HISTORY.md merges by union (2026-12-07)

`.gitattributes`

- Every change appends a section here, so whenever one in-flight branch landed, the next conflicted in this file and `land` ejected it; force push is denied, so the fix was a rebase under a new branch name. `HISTORY.md merge=union` keeps both sides' lines (development directive 25); two sections appended at once may lose the blank line between them.

## Sessions settle questions instead of asking (2026-12-07)

`.claude/settings.json`, `enforcement.toml`, `tests/conformance/autonomy-hooks.test.ts`

- Development directive 26 came from the owner's review of past sessions: most interrupts asked to push, merge or land work already requested, or asked a question whose "(Recommended)" option was then taken.
- The hooks call the shared `autonomy` tool from djdk-inc/development, not a copy in this repo. The weekly miner updates the settled answers there, and every repo reads the same ledger.
- SessionStart installs `land` and `autonomy` with `uv tool install` when either is missing. Before this, `land` was named as the path to `main` here but was not on PATH.

## A stranger can use the template without the owner's toolchain (2026-12-08)

`scripts/hooks/dev-tools.ts`, `.claude/settings.json`, `tests/conformance/autonomy-hooks.test.ts`, `enforcement.toml`, `README.md`, `AGENTS.md`

- The template is public, and djdk-inc/development, which ships `autonomy` and `land`, is private. Before this, opening the repo in Claude Code ran `uv tool install git+https://github.com/djdk-inc/development` at every SessionStart: an unpinned install of remote code on anyone's machine, and a failed one for everyone without access. The Stop and AskUserQuestion hooks then called a missing `autonomy`, and the conformance test failed without it.
- All three now go through `scripts/hooks/dev-tools.ts`. The install runs only when `TEMPLATE_DEV_TOOLS=1` and a tool is missing, and is pinned to one development commit; a missing `autonomy` or a failed install prints a `dev tools skipped:` line and exits 0, never blocks. The pin moves by editing `DEVELOPMENT`; an already-installed toolchain is never touched. This mirrors template-py's `scripts/hooks/dev_tools.py`.
- The conformance test runs each hook command from `.claude/settings.json` with `autonomy`, `land` and the opt-in absent, proves the pin with a stub `uv`, and proves the pass-through with a stub `autonomy`; it no longer needs the real tool, so the gate is green for anyone.
- Personal names, private project names and session statistics were cut from the docs; the reasons stay, attributed to the owner or to another project.
- The shared `land` numbers every `FR-NNN` heading in PRODUCT.md, code fences included, so the first landing rewrote the format example to `FR-1`. The example now reads `FR-<NNN>`, which land's pattern skips (as in template-py).

## Nothing in a pushed change identifies the owner (2026-12-08)

`tools/semgrep.yml`, `scripts/gate.ts`, `tests/conformance/owner-identity.test.ts`, `tests/conformance/gate-selection.test.ts`, `.claude/settings.json`, `enforcement.toml`, `AGENTS.md`, `README.md`

- Ground: the audit for this public repo found 15 commits authored or committed with the owner's personal email, and lines in `AGENTS.md` and `HISTORY.md` naming the owner, the owner's machine and private projects. Development directive 15 already forbade it, but no check held it. This mirrors template-py's scan.
- semgrep's `generic` mode is the rung (development directive 28): the shapes are loose alternatives over free text in any file type. It scans what a push publishes: every changed file, and `work/gate/commits.txt`, the author, committer and message of each pushed commit, which the gate writes out first because semgrep cannot read git metadata. A base the clone lacks widens the record to all of `HEAD`, never to nothing.
- A documents-only push used to run nothing; it now runs this scan alone, because documents are where the leaks were.
- semgrep has no npm package, so it runs through `uvx --from semgrep==<pin>`, with its settings, log and uv's tool directory under `work/` so it writes nothing in the home directory. The first run builds it into uv's cache (about two minutes); later runs take about 3 s. `.claude/settings.json` allows PyPI and `~/.cache/uv` so a sandboxed push can fetch it. A missing `uvx` makes the step red, not skipped (directive 19).
- The public rules hold only shapes that name anyone: a personal mail domain, a home directory. The owner's own identifiers would leak by being listed in a public rule, so they live in `~/.config/semgrep/owner.yml` on the owner's machine; without it the gate says `skipped: owner rules`.
- The canaries in `tests/conformance/owner-identity.test.ts` build their addresses and paths at run time, so the test file itself passes the full-tree scan.

## Hooks find the repo from their cwd (2026-12-08)

`.claude/settings.json`, `tests/conformance/hooks.test.ts`, `tests/conformance/autonomy-hooks.test.ts`, `tests/conformance/no-ci.test.ts`

- Every hook ran `cd "$CLAUDE_PROJECT_DIR" && bun scripts/...`, and `bun scripts/setup.ts --hook` ran wherever the hook started. A desktop session started in a scratch folder and then moved into the repo keeps `CLAUDE_PROJECT_DIR` on the scratch folder, so every hook failed to open its script; template-py hit it first (its c40b888 is the same fix).
- Each hook now takes the git root of its cwd when that root holds its script, else `CLAUDE_PROJECT_DIR`. The cwd comes first because it follows the session after a directory change; the variable stays as the fallback for a session that moved out of the repo.
- When neither holds the script, the hook prints one line naming the script, both places it looked, and the fix. The guard exits 2, so the call is denied (directive 19). The other hooks exit 1: an exit 2 from the Stop hook would block every stop with no way out.
- The resolver is inline in each command, not a shared script, because a shared script would be lost the same way.

## just is the front door (2026-12-21)

- Files: `justfile`, `tools/binaries.toml`, `scripts/binaries.ts`, `scripts/setup.ts`, `tests/conformance/justfile.test.ts`.
- Owner's words: "I typically want tests, releases, etc. to be run through the stack specific build tool, and then just invoked with just. just should not be doing any complicated anything ... same across stacks for invocation, but for each stack, the code might be a little different." Development directive 49. Why: eavesdropper's `scripts/swift.py` was a hand-written build graph, and an agent asking "how do I build or test this?" had no one answer across repos.
- Decided: `just build`, `just test`, `just release` are the same names in every stack; here each is one `bun run` call into `package.json`. `just` is pinned in `tools/binaries.toml` (sha256 from the release's `SHA256SUMS`, checked in `scripts/binaries.ts`) and `scripts/setup.ts` installs it to `~/.local/bin`, so it is on PATH in a fresh shell. The conformance test holds the three recipes to one call with no pipes, conditionals or loops.

## Claude Code hooks retired (2026-12-21)

`scripts/hooks/`, `tests/conformance/hooks.test.ts`, `tests/conformance/autonomy-hooks.test.ts`, `enforcement.toml`, `AGENTS.md`, `README.md`

- Owner policy: no repo keeps a Claude Code hook or a write-blocking guard. `.claude/settings.json` already carried no `hooks` key; the four scripts and their two tests were unused, so they are deleted.
- The `[[guard.bash]]` deny list went with the guard. The gate is the git pre-push hook, the shared `land`, and the GitHub ruleset on `main`. Directive 26 is mapped as prose because its mechanism lives in djdk-inc/development.

## Parity with template-py (2026-12-22)

`lefthook.toml`, `scripts/gate.ts`, `scripts/check.ts`, `scripts/pre-push`, `scripts/gate`, `scripts/setup.ts`, `scripts/release.ts`, `scripts/fr-run.ts`, `goals/land.ts`, `rules/`, `biome.json`, `tools/binaries.toml`, `tests/conformance/`

- template-py moved ahead between 2026-12-08 and 2026-12-21, and this template had only the `just`, settings and hook-removal changes. This brings the rest across, in TypeScript.
- Git hooks run only through lefthook, replacing `.githooks/`: one hook runner in both templates. `scripts/setup.ts` unsets the old `core.hooksPath` so an existing clone moves over by itself.
- `scripts/pre-push` is template-py's wrapper byte for byte: the trunk comes from the remote's HEAD and only `land` may push it.
- Biome stands in for ruff: one locked tool for lint and format. `tsc` strict stands in for pyright, `bunx --no-install` for `uv run --locked`, and `bun audit` for pip-audit.
- The semgrep identity scan and its owner rules are gone, as template-py removed them on 2026-12-13; gitleaks scans for secrets instead. Commit identity is no longer checked by the gate.
- `scripts/land.ts` is gone: the shared `land` is the one way to move the trunk, and releases go through it.
- `goals/land.ts` checks the landed goal with the git CLI: `git cherry` for patch equivalence and `git merge-tree` for squashes, so no git library is needed.
- `devtools/` stays in template-py; a derived project never copies it.

## Replayable traces

`src/ts/traces/`, `src/ts/main.ts`, `evals/fixtures/traces/`, `docs/traces.md`

- Ported from template-py, where the reasons for the format and each redaction rule are recorded: one `traces/1` format, redaction at capture and never later, FR versions to tell an intended change from a regression.
- `patterns.ts` translates the Python regex syntax (Unicode `\w`, `\d`, `\b`) to JavaScript `u` mode, so the redaction patterns stay comparable with template-py's. JavaScript's own `\w` and `\b` are ASCII only and would miss accented and non-Latin names.
- Bun 1.4.5 rewrites non-ASCII characters in `String.raw` literals to `\uXXXX`; `anyCase` decodes them before expanding letters.
- A command can catch any exception, so a divergence is also held on the recorder and re-thrown after the command returns.
- A read or call takes its step when requested, not when it resolves, so concurrent reads replay in the same order.
- Replay rebuilds an error class only from built-ins, the command module's exports and `registerError`, never by importing a name found in a trace.
- Ctrl-C leaves no trace, and integers above 2^53 lose precision.

## Web apps with preview deploys by default (2026-12-22)

`scripts/preview.ts`, `scripts/build.ts`, `scripts/gate.ts`, `public/_headers`, `src/ts/index.html`, `tests/conformance/preview.test.ts`

- The owner builds apps as web apps in the cloud and only needs one alive while looking at a feature; a Mac app is the exception, for the phone, logins or the Mac experience.
- Cloudflare Pages gives one HTTPS link per branch with no DNS or server to set up or tear down, which is what a browser microphone needs. Cloudflare Access with a one-time email code stores no password.
- The script creates the Access application before it deploys, then requests the new URL without a session and deletes the deployment unless Access answers. A preview is private or it does not exist.
- The deploy follows a green pre-push gate and never reddens it: hosting is not part of whether the code is right.
- Not yet run against a live Cloudflare account; `tests/conformance/preview.test.ts` drives a fake API. Whether Access accepts `*.pages.dev` destinations through the API is unconfirmed; if it refuses, the script deploys nothing.

## Settings and toolchain come from the baseline package (2026-12-22)

`baseline.toml`, `baseline.local.toml`, `scripts/gate`, `scripts/gate.ts`, `pyproject.toml`

- The owner asked for the template to drop its own settings and toolchain, pull them dynamically and run more permissively, as the development repo does.
- `pyproject.toml` and `uv.lock` exist only because the package installs its tools into a uv environment. The version there is a placeholder; the project's version stays in `package.json`.
- The package decides which changes need the full run, so the diff selection this repo had is gone.
- This repo's checks are two steps in `baseline.local.toml`: the tree rules on every push, and `scripts/gate` for the rest. The preview deploy runs at the end of the second, because the package has no step after the gate.
- The package has no network entry for this project, so its sandbox allows only the base hosts. Installing from the JavaScript registry inside the macOS sandbox needs an entry added to the package.
