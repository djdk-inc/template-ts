import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const UNLOCKED = /\bbunx\b(?!["',\s]+--no-install\b)/;
const FILES = "{scripts,tests,evals,goals}/**/*";

function unlocked(text: string): string[] {
  return text.split("\n").filter((line) => UNLOCKED.test(line));
}

test("every bunx call runs only what bun.lock installed", () => {
  const files = [...new Bun.Glob(FILES).scanSync(".")].filter((f) => !f.endsWith("locked-tools.test.ts") && !f.includes("fixtures/"));
  const config = ["package.json", "lefthook.toml", "justfile", "playwright.config.ts"];
  const found = [...files, ...config].flatMap((f) => unlocked(readFileSync(f, "utf8")).map((line) => `${f}: ${line.trim()}`));
  expect(found).toEqual([]);
});

test("the check sees both command forms", () => {
  const tool = "bunx";
  expect(unlocked(`${tool} tsc`)).toHaveLength(1);
  expect(unlocked(`["${tool}", "tsc"]`)).toHaveLength(1);
  expect(unlocked(`${tool} --no-install tsc`)).toHaveLength(0);
});
