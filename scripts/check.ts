import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const roots = ["src", "tests", "evals", "scripts"];
const banned = [".js", ".mjs", ".cjs"];
const failures: string[] = [];

function walk(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      walk(path);
    } else if (banned.some((ext) => entry.endsWith(ext))) {
      failures.push(path);
    }
  }
}

for (const root of roots) {
  walk(root);
}

const pkg = await Bun.file("package.json").json();
if (typeof pkg.version !== "string" || pkg.version.length === 0) {
  failures.push("package.json: version missing");
}

if (failures.length > 0) {
  console.error(`check failed:\n${failures.map((f) => `- ${f}`).join("\n")}`);
  process.exit(1);
}

console.log("check passed: TypeScript only, version present in package.json");
