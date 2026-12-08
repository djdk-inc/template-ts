import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("every budget has a check that reads it", () => {
  const budgets = Bun.TOML.parse(readFileSync("budgets.toml", "utf8")) as Record<string, Record<string, number>>;
  const names = Object.entries(budgets).flatMap(([section, values]) => Object.keys(values).map((key) => `${section}.${key}`));
  const code = [...new Bun.Glob("{scripts,tests}/**/*.ts").scanSync(".")]
    .filter((f) => !f.endsWith("budgets.test.ts"))
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  expect(names.filter((name) => !code.includes(name))).toEqual([]);
});
