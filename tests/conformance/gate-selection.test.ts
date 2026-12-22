import { expect, test } from "bun:test";
import { planFor, pushedRanges, SETUP, withoutBrowser } from "../../scripts/gate.ts";

const ZERO = "0".repeat(40);

function names(changed: string[] | null, full = false): [string, string[]] {
  const plan = planFor(changed, full);
  return [plan.selection, plan.steps.map((s) => s.name)];
}

test("documents only runs the tree rules and the secret scan", () => {
  expect(names(["README.md", "docs/notes.md", "LICENSE"])).toEqual(["documents", ["check", "gitleaks"]]);
});

test("the full gate runs every check", () => {
  const commands = [...SETUP, ...planFor([], true).steps].map((s) => s.cmd.join(" ")).join("\n");
  const tools = [
    "install --frozen-lockfile",
    "scripts/setup.ts",
    "scripts/check.ts",
    "biome ci",
    "tsc -p",
    "ast-grep scan",
    "tests/conformance",
    "gate.ts unit",
    "evals/run.ts",
    "playwright test",
    "gitleaks",
    "bun audit"
  ];
  expect(tools.filter((tool) => !commands.includes(tool))).toEqual([]);
});

test("app source and unclassified paths fail closed to the full suite", () => {
  for (const p of ["src/ts/main.ts", "some/new/thing.cfg", ".github/workflows/ci.yml", "tests/support/free-port.ts", "enforcement.toml"]) {
    expect(names([p])[0]).toBe("full");
  }
  expect(names(null)[0]).toBe("full");
});

test("one test file runs that file", () => {
  const plan = planFor(["tests/unit/main.test.ts"], false);
  expect(plan.selection).toBe("partial");
  expect(plan.steps.find((s) => s.name === "unit")?.cmd.at(-1)).toBe("tests/unit/main.test.ts");
  expect(plan.steps.map((s) => s.name)).not.toContain("e2e");
});

test("one spec runs that spec", () => {
  const plan = planFor(["tests/e2e/smoke.spec.ts"], false);
  expect(plan.steps.find((s) => s.name === "e2e")?.cmd.at(-1)).toContain("tests/e2e/smoke.spec.ts");
});

test("pushed refs become ranges, a new branch against the trunk, deletes skipped", () => {
  const stdin = `refs/heads/a aaa refs/heads/a bbb\nrefs/heads/c ccc refs/heads/c ${ZERO}\n(delete) ${ZERO} refs/heads/d ddd\n`;
  expect(pushedRanges(stdin, "origin/main")).toEqual([
    ["bbb", "aaa"],
    ["origin/main", "ccc"]
  ]);
  expect(pushedRanges("garbage\n", "origin/main")).toBeNull();
});

test("the sandboxed pre-push plan drops only the browser suite", () => {
  const full = planFor(null, true);
  expect(withoutBrowser(full).steps.map((s) => s.name)).toEqual(full.steps.map((s) => s.name).filter((n) => n !== "e2e"));
});
