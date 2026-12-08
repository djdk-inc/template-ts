import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

type Event = { stop_hook_active?: boolean; cwd?: string };

const GOAL_POINTER = path.join("work", "goal");
const TAIL_LINES = 40;

function git(root: string, args: string[]): { code: number; out: string } {
  const r = Bun.spawnSync(["git", "-C", root, ...args], { stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString().trim() };
}

function tail(text: string): string {
  return text.split("\n").slice(-TAIL_LINES).join("\n");
}

function baseRef(root: string): string {
  for (const ref of ["origin/main", "main"]) if (git(root, ["rev-parse", "--verify", "--quiet", ref]).code === 0) return ref;
  return "HEAD";
}

function gateFailures(root: string): string | null {
  const base = baseRef(root);
  const committed = git(root, ["diff", "--name-only", `${base}...HEAD`]).out;
  const working = git(root, ["status", "--porcelain", "--untracked-files=all"]).out;
  if (committed === "" && working === "") return null;
  const r = Bun.spawnSync(["bun", path.join(root, "scripts", "gate.ts"), "--base", base], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 ? null : tail(`${r.stdout.toString()}${r.stderr.toString()}`);
}

function goalFailures(root: string): string | null {
  const pointer = path.join(root, GOAL_POINTER);
  if (!existsSync(pointer)) return null;
  const dir = readFileSync(pointer, "utf8").trim().replace(/^~(?=\/)/, homedir());
  const checker = path.join(dir, "check.py");
  const recorded = `${checker}.sha256`;
  if (!existsSync(checker) || !existsSync(recorded)) return `the goal named in ${GOAL_POINTER} has no frozen checker at ${checker}`;
  const expected = readFileSync(recorded, "utf8").split(/\s+/)[0];
  const actual = createHash("sha256").update(readFileSync(checker)).digest("hex");
  if (actual !== expected) return `${checker} no longer matches its recorded sha256: the goal cannot complete`;
  const r = Bun.spawnSync(["python3", checker], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 ? null : tail(`${r.stdout.toString()}${r.stderr.toString()}`);
}

const event = JSON.parse((await Bun.stdin.text()) || "{}") as Event;
if (!event.stop_hook_active) {
  const top = git(event.cwd ?? ".", ["rev-parse", "--show-toplevel"]);
  if (top.code === 0) {
    const found: string[] = [];
    const gate = gateFailures(top.out);
    if (gate !== null) found.push(`The gate is red on this tree's diff:\n${gate}`);
    const goal = goalFailures(top.out);
    if (goal !== null) found.push(`The goal checker is red:\n${goal}`);
    if (found.length > 0) {
      found.push("Fix these before stopping. If one is blocked on access, say what is missing and stop.");
      console.log(JSON.stringify({ decision: "block", reason: found.join("\n\n") }));
    }
  }
}
