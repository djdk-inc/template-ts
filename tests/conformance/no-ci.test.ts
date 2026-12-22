import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("every workflow runs only by hand", () => {
  const files = [...new Bun.Glob(".github/workflows/*.{yml,yaml}").scanSync({ cwd: ".", dot: true })];
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const workflow = Bun.YAML.parse(readFileSync(file, "utf8")) as { on: Record<string, unknown>; jobs: Record<string, { if?: boolean }> };
    expect([file, Object.keys(workflow.on)]).toEqual([file, ["workflow_dispatch"]]);
    expect(Object.values(workflow.jobs).map((job) => job.if)).toEqual(Object.values(workflow.jobs).map(() => false));
  }
});

test("the lefthook pre-push job is baseline's gate, with git's own variables unset", () => {
  const hooks = Bun.TOML.parse(readFileSync("lefthook.toml", "utf8")) as { "pre-push": { jobs: { run: string; use_stdin?: boolean }[] } };
  const gate = hooks["pre-push"].jobs.find((job) => job.run.endsWith("baseline hook pre-push"));
  expect(gate?.use_stdin).toBe(true);
  expect(gate?.run.startsWith("unset $(git rev-parse --local-env-vars);")).toBe(true);
});

test("the repo's own gate steps are wired into baseline's gate", () => {
  const local = Bun.TOML.parse(readFileSync("baseline.local.toml", "utf8")) as { gate: { step: { cmd: string[] }[] } };
  expect(local.gate.step.map((step) => step.cmd.join(" ")).sort()).toEqual(["bash scripts/gate", "bash scripts/gate tree"]);
});
