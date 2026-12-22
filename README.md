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

This repo is a GitHub template repository for TypeScript / Bun / web projects. It carries the reusable structure (product file, history, agent brief, pre-push gate, source layout, tests and evals) with all product content replaced by placeholders. The toolchain is Bun, TypeScript (strict), Biome, ast-grep, Playwright, lefthook and gitleaks. There is no CI: the git pre-push hook is the merge gate.

1. On GitHub, click **Use this template → Create a new repository** (or `gh repo create <owner>/<name> --template djdk-inc/template-ts`).
2. Clone it, then run `just setup` (install `uv`, `just` and `bun` first, and have access to the owner's package registry). That pulls the shared settings and tools from the `baseline` package, installs the dependencies from `bun.lock`, Chromium and the git hooks, the pre-push gate among them.
   One-time host steps, before the first agent session, so no session stops to ask:
   - If git pushes with a `gh` OAuth token, run `gh auth refresh -h github.com -s workflow`; without that scope GitHub refuses any push that changes `.github/workflows/`.
3. Replace every `<placeholder>`: the name and one-liner above, the name and description in `package.json`, the copyright holder in `LICENSE`, and the starter sections of `PRODUCT.md`, `HISTORY.md` and `AGENTS.md`.
4. Write the first real code in `src/ts/`, and the first end-to-end test in `tests/e2e/`.
5. Commit on a branch and `git push`: the pre-push hook runs the gate (`baseline gate`, with this repo's steps in `baseline.local.toml`). A pushed, green branch is ready to land.
6. Land it on `main` with `land <branch...>` from the owner's optional toolchain, or merge it yourself.
Every pushed branch of a web app gets a preview link behind Cloudflare Access once the three secrets in `AGENTS.md` exist. The API token needs Cloudflare Pages edit, Access apps and policies edit, and Access identity providers edit, and Zero Trust must be enabled on the account.

7. From then on, product work flows through `PRODUCT.md`.

For Python projects, use [djdk-inc/template-py](https://github.com/djdk-inc/template-py) instead.
