import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..", "..");
const SCRIPT = path.join(ROOT, "scripts", "hooks", "dev-tools.ts");
const SKIPPED = "dev tools skipped:";
const DEV_TOOLS = ["install", "hook ask", "hook stop"];
const PINNED = /git\+https:\/\/\S+@[0-9a-f]{40}/;

type Group = { matcher?: string; hooks: { command: string }[] };
const settings = JSON.parse(readFileSync(path.join(ROOT, ".claude", "settings.json"), "utf8")) as { hooks: Record<string, Group[]> };

const commands = (event: string, matcher?: string): string[] =>
  (settings.hooks[event] ?? []).filter((g) => matcher === undefined || g.matcher === matcher).flatMap((g) => g.hooks.map((h) => h.command));

function devToolCommand(args: string): string {
  const every = [...commands("SessionStart"), ...commands("PreToolUse", "AskUserQuestion"), ...commands("Stop")];
  const found = every.filter((c) => c.startsWith("s=scripts/hooks/dev-tools.ts;") && c.endsWith(`"$s" ${args}`));
  expect(found, `no single hook runs dev-tools.ts ${args}`).toHaveLength(1);
  return found[0] as string;
}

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

test("every autonomy and land hook goes through dev-tools.ts, and the install is pinned", () => {
  const joined = [...commands("SessionStart"), ...commands("PreToolUse"), ...commands("Stop")].join("\n");
  expect(joined).not.toMatch(/(^|&&\s*)(autonomy|land|uv tool install)\b/m);
  for (const args of DEV_TOOLS) devToolCommand(args);
  expect(readFileSync(SCRIPT, "utf8")).toMatch(new RegExp(`DEVELOPMENT = "${PINNED.source}"`));
});

test("each hook skips with exit 0 when the tools are missing", () => {
  const bin = binDir({});
  for (const args of DEV_TOOLS) {
    const r = run(["/bin/bash", "-c", devToolCommand(args)], bin, false);
    expect(r.code, `${args}: ${r.err}`).toBe(0);
    expect(r.out, args).toContain(SKIPPED);
  }
});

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
