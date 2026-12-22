import { existsSync } from "node:fs";
import path from "node:path";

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

async function setup(sync: boolean): Promise<string[]> {
  if (sync) run(["bun", "install", "--frozen-lockfile"]);
  if (await chromiumInstalled()) return ["chromium: present"];
  run(["bunx", "--no-install", "playwright", "install", "chromium"]);
  return ["chromium: installed"];
}

try {
  console.log((await setup(!process.argv.includes("--no-sync"))).join("\n"));
} catch (error) {
  console.error(`setup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
if (git(["rev-parse", "--abbrev-ref", "HEAD"]).startsWith("work/fr-")) {
  Bun.spawnSync(["bun", "scripts/fr-run.ts", "start"], { cwd: root, stdout: "inherit", stderr: "inherit" });
}
