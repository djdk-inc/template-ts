import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("a release refuses an x bump", () => {
  const r = Bun.spawnSync(["bun", "scripts/release.ts", "--bump", "major", "--dry-run"], { stdout: "pipe", stderr: "pipe" });
  expect(r.exitCode).not.toBe(0);
  expect(`${r.stdout.toString()}${r.stderr.toString()}`).toContain("named release");
});

test("the version is x.y.z", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
});
