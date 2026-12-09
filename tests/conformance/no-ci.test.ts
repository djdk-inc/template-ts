import { afterAll, expect, test } from "bun:test";
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { outsideTmp } from "../../scripts/run-tmp";

const repos: string[] = [];

afterAll(() => {
  for (const dir of repos) rmSync(dir, { recursive: true, force: true });
});

type Hook = { matcher?: string; hooks: { command: string }[] };

test("every workflow runs only by hand", () => {
  const files = [...new Bun.Glob(".github/workflows/*.{yml,yaml}").scanSync({ cwd: ".", dot: true })];
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const workflow = Bun.YAML.parse(readFileSync(file, "utf8")) as { on: Record<string, unknown> };
    expect([file, Object.keys(workflow.on)]).toEqual([file, ["workflow_dispatch"]]);
  }
});

test("the pre-push hook runs the gate with git's own variables unset", () => {
  accessSync(".githooks/pre-push", constants.X_OK);
  expect(readFileSync(".githooks/pre-push", "utf8")).toContain('GATE="$(dirname "$0")/gate"');
  for (const hook of [".githooks/gate", ".githooks/check"]) {
    accessSync(hook, constants.X_OK);
    expect(readFileSync(hook, "utf8")).toContain("unset $(git rev-parse --local-env-vars)");
  }
  expect(readFileSync(".githooks/gate", "utf8")).toContain('exec "$(dirname "$0")/check"');
  expect(readFileSync(".githooks/check", "utf8")).toContain("exec bun scripts/gate.ts --pre-push");
});

function wrapperRepo(gateExit: number): { dir: string; head: string } {
  const dir = mkdtempSync(path.join(outsideTmp(), "wrapper-"));
  repos.push(dir);
  mkdirSync(path.join(dir, ".githooks"));
  copyFileSync(".githooks/pre-push", path.join(dir, ".githooks", "pre-push"));
  writeFileSync(path.join(dir, ".githooks", "gate"), `#!/bin/sh\ncat >/dev/null\nexit ${gateExit}\n`, { mode: 0o755 });
  for (const args of [["init", "-q"], ["add", "-A"], ["commit", "-q", "-m", "x"]]) {
    const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir, stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`git ${args[0]} in ${dir}: ${r.stderr.toString().trim()}`);
  }
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: dir, stdout: "pipe" }).stdout.toString().trim();
  return { dir, head };
}

function push(dir: string, stdin: string): number {
  return Bun.spawnSync(["bash", ".githooks/pre-push"], { cwd: dir, stdin: Buffer.from(stdin), stdout: "ignore", stderr: "ignore" }).exitCode;
}

const ZERO = "0".repeat(40);

test("a green push of a clean HEAD writes the land gate record", () => {
  const { dir, head } = wrapperRepo(0);
  expect(push(dir, `refs/heads/x ${head} refs/heads/x ${ZERO}\n`)).toBe(0);
  expect(existsSync(path.join(dir, ".git", "land", "gate", head))).toBe(true);
});

test("a red push fails and writes no record", () => {
  const { dir, head } = wrapperRepo(1);
  expect(push(dir, `refs/heads/x ${head} refs/heads/x ${ZERO}\n`)).toBe(1);
  expect(existsSync(path.join(dir, ".git", "land", "gate"))).toBe(false);
});

test("a push of only deletes or tags is not gated", () => {
  const { dir, head } = wrapperRepo(1);
  expect(push(dir, `(delete) ${ZERO} refs/heads/x ${head}\nrefs/tags/v1 ${head} refs/tags/v1 ${ZERO}\n`)).toBe(0);
});

test("every session installs the git hook", () => {
  const settings = JSON.parse(readFileSync(".claude/settings.json", "utf8")) as { hooks: { SessionStart: Hook[] } };
  const always = settings.hooks.SessionStart.filter((h) => h.matcher === undefined).flatMap((h) => h.hooks.map((c) => c.command));
  expect(always.some((c) => c.startsWith("s=scripts/setup.ts;") && c.endsWith('"$s" --git-hooks'))).toBe(true);
});
