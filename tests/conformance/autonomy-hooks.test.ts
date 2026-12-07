import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

type Group = { matcher?: string; hooks: { command: string }[] };
const settings = JSON.parse(readFileSync(".claude/settings.json", "utf8")) as { hooks: Record<string, Group[]> };

const commands = (event: string, matcher?: string): string[] =>
  (settings.hooks[event] ?? []).filter((g) => matcher === undefined || g.matcher === matcher).flatMap((g) => g.hooks.map((h) => h.command));

const run = (event: string, payload: unknown): string => {
  const autonomy = Bun.which("autonomy");
  expect(autonomy, "autonomy is not installed: uv tool install git+https://github.com/djdk-inc/development").toBeTruthy();
  const result = Bun.spawnSync([autonomy as string, "hook", event], { stdin: Buffer.from(JSON.stringify(payload)) });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  return result.stdout.toString();
};

test("sessions hold go/no-go endings and settled questions", () => {
  expect(commands("Stop")).toContain("autonomy hook stop");
  expect(commands("PreToolUse", "AskUserQuestion")).toContain("autonomy hook ask");
  expect(commands("SessionStart").some((c) => c.includes("uv tool install") && c.includes("djdk-inc/development"))).toBe(true);
});

test("a go/no-go ending is held and a real blocker passes", () => {
  expect(run("stop", { last_assistant_message: "Tests pass.\n\nShould I push the branch?" })).toContain('"block"');
  expect(run("stop", { last_assistant_message: "NEEDS DAVID: approve the charge?" })).toBe("");
});

test("a recommended option is taken without asking", () => {
  const ask = { questions: [{ question: "Which store?", options: [{ label: "JSONL (Recommended)" }, { label: "SQLite" }] }] };
  expect(run("ask", { tool_input: ask })).toContain('"deny"');
});
