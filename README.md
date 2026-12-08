<h1 align="center"><Project name></h1>

<p align="center"><One line: what this project does, for whom.></p>

## Install

<How a user installs this project. One command or one download, then the one-time setup steps, numbered. State the platforms it supports.>

## What it does

- **<Feature 1>**: <one line>
- **<Feature 2>**: <one line>
- **<Feature 3>**: <one line>

## More

- [PRODUCT.md](PRODUCT.md): every feature, default and rule — and the feature-request queue.
- [AGENTS.md](AGENTS.md): building, testing and releasing.
- [HISTORY.md](HISTORY.md): why the code is the way it is.
- License: MIT — see [LICENSE](LICENSE).

---

## Starting a project from this template

This repo is a GitHub template repository. It carries the reusable structure of a project — product file, history, agent brief, pre-push gate, source layout, tests and evals — with all product content replaced by placeholders.

1. On GitHub, click **Use this template → Create a new repository** (or `gh repo create <owner>/<name> --template djdk-inc/template-ts`).
2. Clone it, then run `bun scripts/setup.ts`. It installs the pre-push gate (`core.hooksPath=.githooks`), the dependencies, and Chromium.
   One-time host steps, before the first agent session, so no session stops to ask:
   - If git pushes with a `gh` OAuth token, run `gh auth refresh -h github.com -s workflow`. Without that scope GitHub refuses any push that changes `.github/workflows/`.
   - Turn on a ruleset for `main` that blocks force pushes and deletion. Require no status check and no pull request: there is no CI, and `land` fast-forwards `main` itself. The PreToolUse guard in `.claude/settings.json` is a second line of defense.
3. Replace every `<placeholder>`: the project name and one-liner above, the description in `package.json`, the copyright holder in `LICENSE`, and the starter sections of `PRODUCT.md`, `HISTORY.md`, and `AGENTS.md`.
4. Write the first real code in `src/ts/` (add `src/python/` or another language folder only when the project actually gains that language), and the first end-to-end test in `tests/e2e/`.
5. Run `bun run test` — it must pass before the first commit counts. The gate needs `uv` on PATH: it runs semgrep, pinned, through `uvx`. semgrep's two identity rules in `tools/semgrep.yml` (a personal email address, a home directory path) scan every push, documents and commit authors included, so commit with your GitHub noreply address. To catch your own name or private project names too, put rules in `~/.config/semgrep/owner.yml`: they never enter a repo, so they cannot leak what they list.
6. Commit on a branch and push it. The pre-push hook is the gate; never skip it. Land the branch with the shared `land <branch>`, the only way `main` moves; it reads the remote HEAD back to verify the landing. `land` and `autonomy` are the owner's private toolchain: set `TEMPLATE_DEV_TOOLS=1` to have SessionStart install them, or merge through your own review without them; their hooks skip with a message when they are missing.
7. From then on, product work flows through `PRODUCT.md`: the owner publishes feature requests there, an agent picks one up by number and builds it end to end.
8. To have an agent build unattended, start it headless from the repo root with the outcome as a `/goal`:

   ```sh
   mkdir -p work && claude -p "/goal Every shipped feature in PRODUCT.md is implemented and bun run test passes." --permission-mode auto --output-format stream-json --verbose > work/run.jsonl
   ```

   `/goal` must open the prompt; a goal pasted into a larger message is not parsed. The run's last `result` event holds its duration, turns, cost and `permission_denials`, the prompts it would have shown you.
