import { existsSync } from "node:fs";
import path from "node:path";

type Event = { tool_input?: { file_path?: unknown } };

const ROOT = path.resolve(import.meta.dir, "..", "..");

const event = JSON.parse((await Bun.stdin.text()) || "{}") as Event;
const filePath = event.tool_input?.file_path;
if (typeof filePath === "string") {
  const target = path.resolve(filePath);
  const inside = !path.relative(ROOT, target).startsWith("..");
  if (inside && target.endsWith(".ts") && existsSync(target)) {
    const scan = Bun.spawnSync(["bunx", "ast-grep", "scan", target], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    if (scan.exitCode !== 0) {
      const found = `${scan.stdout.toString()}${scan.stderr.toString()}`.trim();
      const reason = `after-edit: ${path.relative(ROOT, target)} breaks a rule that runs at commit; fix it now:\n${found}`;
      console.log(JSON.stringify({ decision: "block", reason }));
    }
  }
}
