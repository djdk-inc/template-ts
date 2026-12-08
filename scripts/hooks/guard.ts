import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

type Event = { tool_name?: string; tool_input?: Record<string, unknown> };
type Rules = { guard: { bash: { pattern: string; reason: string }[] } };

const ROOT = path.resolve(import.meta.dir, "..", "..");
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

async function bashRules(): Promise<{ pattern: RegExp; reason: string }[]> {
  const data = Bun.TOML.parse(await Bun.file(path.join(ROOT, "enforcement.toml")).text()) as Rules;
  return data.guard.bash.map((rule) => ({ pattern: new RegExp(rule.pattern), reason: rule.reason }));
}

function existingDir(target: string): string {
  let current = existsSync(target) && statSync(target).isDirectory() ? target : path.dirname(target);
  while (!existsSync(current) && current !== path.dirname(current)) current = path.dirname(current);
  return current;
}

function branchOf(target: string): string {
  const result = Bun.spawnSync(["git", "-C", existingDir(target), "branch", "--show-current"], { stdout: "pipe", stderr: "pipe" });
  return result.exitCode === 0 ? result.stdout.toString().trim() : "";
}

function editReason(filePath: string): string | null {
  const target = path.resolve(filePath.replace(/^~(?=\/)/, homedir()));
  if (path.basename(target) === "check.py" && existsSync(`${target}.sha256`)) {
    return "this goal checker is frozen; what done means changes only in a new talk with the owner (directive 01)";
  }
  if (branchOf(target) === "main") return "edits happen on a work branch in its own worktree, never on main (directives 05, 16)";
  return null;
}

export async function decide(event: Event): Promise<string | null> {
  const input = event.tool_input ?? {};
  if (event.tool_name === "Bash") {
    const command = String(input.command ?? "");
    for (const rule of await bashRules()) if (rule.pattern.test(command)) return rule.reason;
    return null;
  }
  if (EDIT_TOOLS.has(event.tool_name ?? "")) {
    const target = input.file_path ?? input.notebook_path;
    return typeof target === "string" && target.length > 0 ? editReason(target) : null;
  }
  return null;
}

if (import.meta.main) {
  let reason: string | null;
  try {
    reason = await decide(JSON.parse((await Bun.stdin.text()) || "{}") as Event);
  } catch (error) {
    reason = `the guard could not read its rules or the event, so it holds the call (${String(error)}; directive 19)`;
  }
  if (reason !== null) {
    console.log(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `guard: ${reason}` }
      })
    );
  }
}
