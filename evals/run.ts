import { mkdirSync } from "node:fs";
import { projectName } from "../src/ts/main";
import { cases } from "./cases";

const baseline = (await Bun.file("evals/baseline.json").json()) as {
  passing: string[];
};

function replayed(): string {
  const done = Bun.spawnSync([process.execPath, "src/ts/traces/cli.ts", "replay", "evals/fixtures/traces", "--all", "--json"]);
  const { counts } = JSON.parse(done.stdout.toString()) as { counts: Record<string, number> };
  return `PASS=${counts.PASS} FAIL=${counts.FAIL}`;
}

const results = cases.map((c) => {
  const actual = c.input === "projectName" ? projectName() : replayed();
  return { id: c.id, pass: actual === c.expected, expected: c.expected, actual };
});

const passing = results.filter((r) => r.pass).map((r) => r.id);
const regressions = baseline.passing.filter((id) => !passing.includes(id));
const unrecorded = passing.filter((id) => !baseline.passing.includes(id));
const failures = results.filter((r) => !r.pass);

mkdirSync("work", { recursive: true });
await Bun.write("work/evals.json", `${JSON.stringify({ passing, failures }, null, 2)}\n`);

if (regressions.length > 0 || failures.length > 0 || unrecorded.length > 0) {
  console.error(
    `evals failed: failures=${failures.map((f) => f.id).join(",")} regressions=${regressions.join(",")} passing, not in evals/baseline.json=${unrecorded.join(",")}`
  );
  process.exit(1);
}

console.log(`evals passed: ${passing.length}/${results.length} cases`);
