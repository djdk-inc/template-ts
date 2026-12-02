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
