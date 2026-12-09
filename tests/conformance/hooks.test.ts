import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { outsideTmp } from "../../scripts/run-tmp";

const ROOT = path.resolve(import.meta.dir, "..", "..");
const repos: string[] = [];

afterAll(() => {
  for (const dir of repos) rmSync(dir, { recursive: true, force: true });
});

function hook(name: string, event: unknown, cwd = ROOT): string {
  const r = Bun.spawnSync(["bun", path.join(ROOT, "scripts", "hooks", name)], {
    cwd,
    stdin: Buffer.from(JSON.stringify(event)),
    stdout: "pipe",
    stderr: "pipe"
  });
  expect(r.exitCode).toBe(0);
  return r.stdout.toString();
}

function denied(command: string): boolean {
  return hook("guard.ts", { tool_name: "Bash", tool_input: { command } }).includes('"deny"');
}

function repo(branch: string): string {
  const dir = mkdtempSync(path.join(outsideTmp(), "hook-"));
  repos.push(dir);
  for (const args of [["init", "-q", "-b", branch], ["commit", "-q", "--allow-empty", "-m", "start"]]) {
    const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir, stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`git ${args[0]} in ${dir}: ${r.stderr.toString().trim()}`);
  }
  return dir;
}

test("the guard denies bypassing the gate", () => {
  for (const command of [
    "git commit --no-verify -m x",
    "git commit -nm x",
    "git push --no-verify origin work/x",
    "git push --force origin main",
    "git push origin main",
    "git push origin HEAD:main",
    "git push origin HEAD:refs/heads/main",
    "git push --force origin work/x",
    "git push --force-with-lease origin work/x",
    "git push -f origin work/x",
    "git push origin +work/x",
    "git config core.hooksPath /dev/null",
    "git config core.hookspath /dev/null",
    "git -c core.hooksPath=/dev/null push origin work/x",
    "LEFTHOOK=0 git push origin work/x",
    "LEFTHOOK=0 git commit -m x"
  ]) {
    expect(denied(command)).toBe(true);
  }
});

test("the guard allows ordinary work", () => {
  for (const command of [
    "git status",
    "git commit -m 'note the main idea'",
    "git push -u origin work/main-menu",
    "git push --follow-tags origin work/x",
    "start=$(date +%s); git push -u origin HEAD > work/push.txt 2>&1; echo $(( $(date +%s) - start ))",
    "git push origin work/x && rm -rf work/y",
    "land work/a work/b"
  ]) {
    expect(denied(command)).toBe(false);
  }
});

test("the guard denies edits on main and to frozen checkers", () => {
  expect(hook("guard.ts", { tool_name: "Edit", tool_input: { file_path: path.join(repo("main"), "a.ts") } })).toContain('"deny"');
  expect(hook("guard.ts", { tool_name: "Write", tool_input: { file_path: path.join(repo("work/x"), "new", "b.ts") } })).not.toContain('"deny"');
  const goal = mkdtempSync(path.join(tmpdir(), "goal-"));
  writeFileSync(path.join(goal, "check.py"), "");
  writeFileSync(path.join(goal, "check.py.sha256"), "x  check.py\n");
  expect(hook("guard.ts", { tool_name: "Edit", tool_input: { file_path: path.join(goal, "check.py") } })).toContain("frozen");
});

test("the stop gate lets a clean tree stop", () => {
  const dir = repo("work/x");
  expect(hook("stop-gate.ts", { stop_hook_active: false, cwd: dir }, dir)).not.toContain('"block"');
});

test("the stop gate blocks on a tampered goal", () => {
  const dir = repo("work/x");
  const goal = mkdtempSync(path.join(tmpdir(), "goal-"));
  writeFileSync(path.join(goal, "check.py"), "print('ok')\n");
  writeFileSync(path.join(goal, "check.py.sha256"), `${"0".repeat(64)}  check.py\n`);
  writeFileSync(path.join(dir, ".git", "info", "exclude"), "work/\n");
  mkdirSync(path.join(dir, "work"));
  writeFileSync(path.join(dir, "work", "goal"), goal);
  const out = hook("stop-gate.ts", { stop_hook_active: false, cwd: dir }, dir);
  expect(out).toContain('"block"');
  expect(out).toContain("sha256");
});

test("after-edit reports a comment", () => {
  mkdirSync(path.join(ROOT, "work"), { recursive: true });
  const probe = path.join(ROOT, "work", "after-edit-probe.ts");
  writeFileSync(probe, "// a comment\nexport const value = 1;\n");
  const out = hook("after-edit.ts", { tool_name: "Write", tool_input: { file_path: probe } });
  Bun.spawnSync(["rm", "-f", probe]);
  expect(out).toContain('"block"');
  expect(out).toContain("no-comments");
});

type Group = { hooks: { command: string }[] };
const settings = JSON.parse(readFileSync(path.join(ROOT, ".claude", "settings.json"), "utf8")) as { hooks: Record<string, Group[]> };
const commands = Object.values(settings.hooks).flatMap((groups) => groups.flatMap((g) => g.hooks.map((h) => h.command)));
const guardCommand = (): string => {
  const found = commands.filter((c) => c.startsWith("s=scripts/hooks/guard.ts;"));
  expect(found, "no single hook runs the guard").toHaveLength(1);
  return found[0] as string;
};

function runCommand(command: string, cwd: string, projectDir: string, event: unknown, pathVar?: string) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: projectDir, ...(pathVar ? { PATH: pathVar } : {}) };
  const r = Bun.spawnSync(["/bin/sh", "-c", command], { cwd, env, stdin: Buffer.from(JSON.stringify(event)), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

function recordingBun(): { pathVar: string; record: string } {
  const dir = mkdtempSync(path.join(outsideTmp(), "bin-"));
  repos.push(dir);
  const record = path.join(dir, "bun-cwd");
  writeFileSync(path.join(dir, "bun"), `#!/bin/sh\npwd > "${record}"\n`);
  chmodSync(path.join(dir, "bun"), 0o755);
  return { pathVar: `${dir}:/usr/bin:/bin`, record };
}

test("every hook finds the repo from its cwd, or else from CLAUDE_PROJECT_DIR", () => {
  const { pathVar, record } = recordingBun();
  const scratch = repo("work/x");
  for (const [cwd, projectDir] of [[path.join(ROOT, "scripts"), scratch], [scratch, ROOT]] as const) {
    for (const command of commands) {
      rmSync(record, { force: true });
      const r = runCommand(command, cwd, projectDir, {}, pathVar);
      expect(r.code, `${command}: ${r.err}`).toBe(0);
      expect(realpathSync(readFileSync(record, "utf8").trim())).toBe(realpathSync(ROOT));
    }
  }
});

test("the guard judges from the repo when CLAUDE_PROJECT_DIR is a scratch folder", () => {
  const scratch = repo("work/x");
  const pushMain = runCommand(guardCommand(), path.join(ROOT, "scripts"), scratch, { tool_name: "Bash", tool_input: { command: "git push --force origin main" } });
  const status = runCommand(guardCommand(), path.join(ROOT, "scripts"), scratch, { tool_name: "Bash", tool_input: { command: "git status" } });
  expect([pushMain.code, status.code], pushMain.err + status.err).toEqual([0, 0]);
  expect(pushMain.out).toContain('"deny"');
  expect(status.out).not.toContain('"deny"');
});

test("a hook that cannot find its script says where it looked", () => {
  const { pathVar, record } = recordingBun();
  const scratch = repo("work/x");
  const elsewhere = mkdtempSync(path.join(outsideTmp(), "elsewhere-"));
  repos.push(elsewhere);
  for (const command of commands) {
    const r = runCommand(command, scratch, elsewhere, {}, pathVar);
    const script = command.split(";", 1)[0]?.replace(/^s=/, "") ?? "";
    expect(r.code, command).toBe(script.endsWith("guard.ts") ? 2 : 1);
    expect(r.err.split("\n").filter(Boolean)).toHaveLength(1);
    expect(r.err).toContain(script);
    expect(r.err).toContain(elsewhere);
    expect(r.err).not.toContain("error:");
    expect(existsSync(record)).toBe(false);
  }
});
