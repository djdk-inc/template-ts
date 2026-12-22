import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { installBinaries } from "./binaries";

const root = path.resolve(import.meta.dir, "..");

function git(args: string[]): string {
  return Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" })
    .stdout.toString()
    .trim();
}

function run(command: string[]): void {
  const result = Bun.spawnSync(command, { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    const output = `${result.stdout.toString()}${result.stderr.toString()}`.trim().split("\n").slice(-5).join("\n");
    throw new Error(`${command.join(" ")} exited ${result.exitCode}\n${output}`);
  }
}

async function chromiumInstalled(): Promise<boolean> {
  const { chromium } = await import("@playwright/test");
  return existsSync(chromium.executablePath());
}

function installHooks(): string {
  if (!existsSync(path.join(root, ".git"))) return "hooks: skipped (not a git checkout)";
  if (git(["config", "--get", "core.hooksPath"]) === ".githooks") git(["config", "--unset", "core.hooksPath"]);
  const hooks = git(["rev-parse", "--path-format=absolute", "--git-path", "hooks"]);
  if (existsSync(hooks)) for (const file of readdirSync(hooks)) if (file.endsWith(".sample")) rmSync(path.join(hooks, file));
  run(["bunx", "--no-install", "lefthook", "install"]);
  return "hooks: lefthook installed";
}

async function setup(binariesOnly: boolean): Promise<string[]> {
  if (!binariesOnly) run(["bun", "install", "--frozen-lockfile"]);
  const lines = await installBinaries();
  if (await chromiumInstalled()) {
    lines.push("chromium: present");
  } else {
    run(["bunx", "--no-install", "playwright", "install", "chromium"]);
    lines.push("chromium: installed");
  }
  if (!binariesOnly) lines.push(installHooks());
  return lines;
}

try {
  console.log((await setup(process.argv.includes("--binaries"))).join("\n"));
} catch (error) {
  console.error(`setup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
if (git(["rev-parse", "--abbrev-ref", "HEAD"]).startsWith("work/fr-")) {
  Bun.spawnSync(["bun", "scripts/fr-run.ts", "start"], { cwd: root, stdout: "inherit", stderr: "inherit" });
}
