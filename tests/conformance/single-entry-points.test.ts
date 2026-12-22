import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const SKIP = /^(node_modules|work|dist|release|test-results|playwright-report|\.venv|\.baseline)\//;

function definedIn(pattern: RegExp): string[] {
  return [...new Bun.Glob("**/*.{toml,ts,json,yml,yaml}").scanSync({ cwd: ".", dot: true })]
    .filter((f) => !SKIP.test(f) && !f.startsWith(".git/") && f !== "bun.lock")
    .filter((f) => pattern.test(readFileSync(f, "utf8")))
    .sort();
}

test("the version lives only in package.json", () => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  const escaped = version.replace(/\./g, "\\.");
  expect(definedIn(new RegExp(`\\bversion\\b\\W+${escaped}\\b`))).toEqual(["package.json"]);
});

test("budgets are tightened only in baseline.local.toml", () => {
  expect(definedIn(/^full_seconds\s*=/m)).toEqual(["baseline.local.toml", "budgets.toml"]);
});

test("the directive map lives only in enforcement.toml", () => {
  expect(definedIn(/^directives_through\s*=/m)).toEqual(["enforcement.toml"]);
});
