import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..", "..");
const CANARIES: Record<string, [file: string, source: string]> = {
  "no-comments": ["a.ts", "// a comment\nexport const value = 1;\n"],
  "no-console-debug": ["b.ts", "export const value = 1;\nconsole.debug(value);\n"],
  "no-comments-bash": ["c.sh", "#!/bin/sh\n# a comment\ntrue\n"],
  "no-comments-yaml": ["d.yml", "# a comment\nkey: 1\n"]
};

function scan(file: string): { code: number; out: string } {
  const r = Bun.spawnSync(["bunx", "--no-install", "ast-grep", "scan", "--config", path.join(ROOT, "sgconfig.yml"), file], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe"
  });
  return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}` };
}

test("every rule has a canary", () => {
  const rules = readdirSync(path.join(ROOT, "rules"))
    .filter((f) => f.endsWith(".yml"))
    .map((f) => f.replace(/\.yml$/, ""))
    .sort();
  expect(rules).toEqual(Object.keys(CANARIES).sort());
});

test("every rule rejects its canary", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canary-"));
  for (const [rule, [name, source]] of Object.entries(CANARIES)) {
    const file = path.join(dir, name);
    writeFileSync(file, source);
    const result = scan(file);
    expect(result.code).not.toBe(0);
    expect(result.out).toContain(rule);
  }
});

test("a marked exception passes", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "canary-")), "marked.ts");
  writeFileSync(file, "export const value = 1; // exception: mirrors the wire format\n");
  expect(scan(file).code).toBe(0);
});
