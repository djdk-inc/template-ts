import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..", "..");
const SCRIPT = path.join(ROOT, "scripts", "hooks", "dev-tools.ts");
const SKIPPED = "dev tools skipped:";
const PINNED = /git\+https:\/\/\S+@[0-9a-f]{40}/;

function binDir(stubs: Record<string, string>): string {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "dev-tools-")), "bin");
  mkdirSync(dir);
  symlinkSync(process.execPath, path.join(dir, "bun"));
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(dir, name), 0o755);
  }
  return dir;
}

function env(bin: string, optIn: boolean): Record<string, string> {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => k !== "TEMPLATE_DEV_TOOLS" && v !== undefined)) as Record<string, string>;
  return { ...base, PATH: `${bin}:/usr/bin:/bin`, CLAUDE_PROJECT_DIR: ROOT, ...(optIn ? { TEMPLATE_DEV_TOOLS: "1" } : {}) };
}

function run(argv: string[], bin: string, optIn: boolean) {
  const r = Bun.spawnSync(argv, { env: env(bin, optIn), stdin: Buffer.from("{}"), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

test("the install is opt-in and pinned, and a failed install skips", () => {
  const record = path.join(mkdtempSync(path.join(tmpdir(), "dev-tools-")), "uv-args");
  const bin = binDir({ uv: `echo "$@" > ${record}\nexit 1` });
  const off = run(["bun", SCRIPT, "install"], bin, false);
  expect([off.code, existsSync(record)]).toEqual([0, false]);
  expect(off.out).toContain("TEMPLATE_DEV_TOOLS=1");
  const on = run(["bun", SCRIPT, "install"], bin, true);
  expect(on.code).toBe(0);
  expect(on.out).toContain(SKIPPED);
  expect(readFileSync(record, "utf8")).toMatch(new RegExp(`^tool install --quiet ${PINNED.source}\\n$`));
});

test("an installed autonomy gets the event and its answer passes through", () => {
  const bin = binDir({ autonomy: 'cat >/dev/null\necho "{\\"decision\\": \\"block\\", \\"event\\": \\"$2\\"}"\nexit 3' });
  for (const event of ["stop", "ask"]) {
    const r = run(["bun", SCRIPT, "hook", event], bin, false);
    expect(r.code).toBe(3);
    expect(JSON.parse(r.out)).toEqual({ decision: "block", event });
  }
});
