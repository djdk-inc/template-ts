import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  backupFailures,
  configFailures,
  dataFailures,
  diffFailures,
  failures,
  layoutFailures,
  placeholderFailures,
  shimFailures,
  tomlComments
} from "../../scripts/check";
import { outsideTmp } from "../../scripts/run-tmp";

const made: string[] = [];

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function scratch(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(outsideTmp(), "tree-"));
  made.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
}

function commit(dir: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    Bun.spawnSync(["mkdir", "-p", path.dirname(path.join(dir, name))]);
    writeFileSync(path.join(dir, name), text);
  }
  for (const args of [
    ["add", "-A"],
    ["commit", "-q", "-m", "x"]
  ]) {
    Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir });
  }
}

const rules = (found: { rule: string }[]) => found.map((f) => f.rule);

test("this tree passes every rule", () => {
  expect(failures(process.cwd(), []).found).toEqual([]);
});

test("another language and a stray file under src are refused", () => {
  expect(rules(layoutFailures(["scripts/a.js"]))).toEqual(["typescript-only"]);
  expect(rules(layoutFailures(["src/ts/data.json"]))).toEqual(["src-layout"]);
  expect(layoutFailures(["src/ts/a.ts", "src/ts/index.html"])).toEqual([]);
});

test("a second config home and non-TOML config are refused", () => {
  expect(rules(configFailures([".eslintrc.json", "settings.yaml", "app.ini"]))).toEqual(["second-config-home", "config-is-toml", "config-is-toml"]);
  expect(configFailures(["rules/x.yml", "lefthook.toml", "package.json"])).toEqual([]);
});

test("bundled data, big files and backups are refused", () => {
  const dir = scratch({ "rows.csv": "a\n", "big.ts": "x".repeat(20) });
  expect(rules(dataFailures(dir, ["rows.csv", "big.ts"], 10))).toEqual(["data-bundled", "file-too-big"]);
  expect(rules(backupFailures(["a.ts.bak", "backups/a.ts", "a.ts"]))).toEqual(["backup-copy", "backup-copy"]);
});

test("CLAUDE.md is the one import line", () => {
  expect(shimFailures(scratch({ "CLAUDE.md": "@AGENTS.md\n" }))).toEqual([]);
  expect(rules(shimFailures(scratch({ "CLAUDE.md": "Read AGENTS.md\n" })))).toEqual(["claude-shim"]);
});

test("a derived project has no placeholder left, the template may", () => {
  const dir = scratch({ "README.md": "# <Project name>\n`<name>`\n" });
  expect(placeholderFailures(dir, ["README.md"], "derived").map((f) => f.found)).toEqual(["<Project name>"]);
  expect(placeholderFailures(dir, ["README.md"], "template")).toEqual([]);
});

test("TOML comments are found outside strings", () => {
  expect(tomlComments('a = "#no"\n# yes\n').map((c) => c.line)).toEqual([2]);
});

test("a src change needs its reason, and a docs-only change never bumps the version", () => {
  const dir = scratch({ "package.json": '{"name":"x","version":"1.0.0"}' });
  Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
  commit(dir, {});
  const base = () => Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: dir, stdout: "pipe" }).stdout.toString().trim();
  let start = base();
  commit(dir, { "src/ts/a.ts": "export {};\n", "scripts/b.ts": "export {};\n" });
  expect(rules(diffFailures(dir, `${start}...HEAD`))).toEqual(["src-without-reason", "new-file-without-history"]);
  start = base();
  commit(dir, { "README.md": "x\n", "package.json": '{"name":"x","version":"1.0.1"}' });
  expect(rules(diffFailures(dir, `${start}...HEAD`))).toEqual(["docs-only-bump"]);
  expect(rules(diffFailures(dir, "nope...HEAD"))).toEqual(["diff-unreadable"]);
});
