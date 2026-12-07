import { expect, test } from "bun:test";
import { accessSync, constants, readFileSync } from "node:fs";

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
  for (const hook of [".githooks/pre-push", ".githooks/check"]) {
    accessSync(hook, constants.X_OK);
    expect(readFileSync(hook, "utf8")).toContain("unset $(git rev-parse --local-env-vars)");
  }
  expect(readFileSync(".githooks/pre-push", "utf8")).toContain('exec "$(dirname "$0")/check"');
  expect(readFileSync(".githooks/check", "utf8")).toContain("exec bun scripts/gate.ts --pre-push");
});

test("every session installs the git hook", () => {
  const settings = JSON.parse(readFileSync(".claude/settings.json", "utf8")) as { hooks: { SessionStart: Hook[] } };
  const always = settings.hooks.SessionStart.filter((h) => h.matcher === undefined).flatMap((h) => h.hooks.map((c) => c.command));
  expect(always.some((c) => c.includes("scripts/setup.ts --git-hooks"))).toBe(true);
});
