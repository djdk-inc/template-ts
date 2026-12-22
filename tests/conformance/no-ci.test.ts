import { afterAll, expect, test } from "bun:test";
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { outsideTmp } from "../../scripts/run-tmp";

const repos: string[] = [];

afterAll(() => {
  for (const dir of repos) rmSync(dir, { recursive: true, force: true });
});

test("every workflow runs only by hand", () => {
  const files = [...new Bun.Glob(".github/workflows/*.{yml,yaml}").scanSync({ cwd: ".", dot: true })];
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const workflow = Bun.YAML.parse(readFileSync(file, "utf8")) as { on: Record<string, unknown>; jobs: Record<string, { if?: boolean }> };
    expect([file, Object.keys(workflow.on)]).toEqual([file, ["workflow_dispatch"]]);
    expect(Object.values(workflow.jobs).map((job) => job.if)).toEqual(Object.values(workflow.jobs).map(() => false));
  }
});

test("the lefthook pre-push job is the gate, with git's own variables unset", () => {
  const hooks = Bun.TOML.parse(readFileSync("lefthook.toml", "utf8")) as { "pre-push": { jobs: { run: string; use_stdin?: boolean }[] } };
  const gate = hooks["pre-push"].jobs.find((job) => job.run.endsWith("scripts/pre-push"));
  expect(gate?.use_stdin).toBe(true);
  expect(gate?.run.startsWith("unset $(git rev-parse --local-env-vars);")).toBe(true);
  for (const file of ["scripts/pre-push", "scripts/gate"]) accessSync(file, constants.X_OK);
  expect(readFileSync("scripts/gate", "utf8")).toContain("exec bun scripts/gate.ts --pre-push");
});

const TRUNK = "trunk";

function wrapperRepo(gateExit: number, remoteHead = true): { dir: string; head: string } {
  const dir = mkdtempSync(path.join(outsideTmp(), "wrapper-"));
  repos.push(dir);
  mkdirSync(path.join(dir, "scripts"));
  copyFileSync("scripts/pre-push", path.join(dir, "scripts", "pre-push"));
  writeFileSync(path.join(dir, "scripts", "gate"), `#!/bin/sh\ncat >/dev/null\nexit ${gateExit}\n`, { mode: 0o755 });
  for (const args of [
    ["init", "-q"],
    ["add", "-A"],
    ["commit", "-q", "-m", "x"]
  ]) {
    const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir, stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`git ${args[0]} in ${dir}: ${r.stderr.toString().trim()}`);
  }
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: dir, stdout: "pipe" }).stdout.toString().trim();
  if (remoteHead) {
    Bun.spawnSync(["git", "update-ref", `refs/remotes/origin/${TRUNK}`, "HEAD"], { cwd: dir });
    Bun.spawnSync(["git", "symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${TRUNK}`], { cwd: dir });
  }
  return { dir, head };
}

function push(dir: string, stdin: string): number {
  return Bun.spawnSync(["bash", "scripts/pre-push"], { cwd: dir, stdin: Buffer.from(stdin), stdout: "ignore", stderr: "ignore" }).exitCode;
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

test("a push to the trunk is refused before the gate runs", () => {
  const { dir, head } = wrapperRepo(0);
  expect(push(dir, `refs/heads/x ${head} refs/heads/${TRUNK} ${ZERO}\n`)).toBe(1);
  expect(existsSync(path.join(dir, ".git", "land", "gate"))).toBe(false);
});

test("with no remote HEAD every push is refused", () => {
  const { dir, head } = wrapperRepo(0, false);
  expect(push(dir, `refs/heads/x ${head} refs/heads/x ${ZERO}\n`)).toBe(1);
});
