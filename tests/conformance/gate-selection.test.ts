import { expect, test } from "bun:test";
import { planFor, withoutBrowser } from "../../scripts/gate";

function names(changed: string[] | null, full = false): [string, string[]] {
  const plan = planFor(changed, full);
  return [plan.selection, plan.steps.map((s) => s.name)];
}

test("documents only runs the identity scan alone", () => {
  expect(names(["README.md", "docs/notes.md", "LICENSE"])).toEqual(["documents", ["semgrep"]]);
});

test("app source runs the full suite", () => {
  const [selection, steps] = names(["src/ts/main.ts"]);
  expect(selection).toBe("full");
  for (const step of ["check", "typecheck", "ast-grep", "conformance", "unit", "evals", "e2e", "semgrep"]) expect(steps).toContain(step);
});

test("one test file runs that file", () => {
  const plan = planFor(["tests/unit/main.test.ts"], false);
  expect(plan.selection).toBe("partial");
  expect(plan.steps.find((s) => s.name === "unit")?.cmd.at(-1)).toBe("tests/unit/main.test.ts");
  expect(plan.steps.map((s) => s.name)).not.toContain("e2e");
});

test("an unclassified path fails closed to the full suite", () => {
  for (const p of ["some/new/thing.cfg", ".github/workflows/ci.yml", "tests/support/free-port.ts", "enforcement.toml"]) {
    expect(names([p])[0]).toBe("full");
  }
});

test("an unknown base fails closed to the full suite", () => {
  expect(names(null)[0]).toBe("full");
});

test("the full suite always runs the typecheck", () => {
  expect(names([], true)[1]).toContain("typecheck");
});

test("one spec runs that spec alongside the other steps", () => {
  const plan = planFor(["tests/e2e/smoke.spec.ts"], false);
  expect(plan.selection).toBe("partial");
  expect(plan.steps.find((s) => s.name === "e2e")?.cmd.at(-1)).toContain("tests/e2e/smoke.spec.ts");
});

test("the sandboxed pre-push plan drops only the browser suite", () => {
  const full = planFor(null, true);
  const names = withoutBrowser(full).steps.map((s) => s.name);
  expect(names).toEqual(full.steps.map((s) => s.name).filter((n) => n !== "e2e"));
});
