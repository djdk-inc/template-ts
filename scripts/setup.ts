import { existsSync } from "node:fs";
import path from "node:path";
import { installBinaries } from "./binaries";

const root = path.resolve(import.meta.dir, "..");
const hook = process.argv.includes("--hook");
const HOOKS_PATH = ".githooks";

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

function installGitHooks(): string {
  const current = Bun.spawnSync(["git", "config", "--get", "core.hooksPath"], { cwd: root, stdout: "pipe" }).stdout.toString().trim();
  if (current === HOOKS_PATH) return `git hooks: ${HOOKS_PATH} (pre-push is the gate)`;
  run(["git", "config", "core.hooksPath", HOOKS_PATH]);
  return `git hooks: installed ${HOOKS_PATH} (pre-push is the gate)`;
}

async function setup(): Promise<string[]> {
  const lines = [installGitHooks()];
  run(["bun", "install", "--frozen-lockfile"]);
  lines.push("dependencies: installed from bun.lock");
  lines.push(...(await installBinaries()));
  if (await chromiumInstalled()) {
    lines.push("chromium: present");
  } else {
    run(["bunx", "playwright", "install", "chromium"]);
    lines.push("chromium: installed");
  }
  return lines;
}

if (process.argv.includes("--git-hooks")) {
  try {
    installGitHooks();
  } catch (error) {
    console.log(`git hooks not installed: ${error instanceof Error ? error.message : String(error)}`);
  }
  process.exit(0);
}

try {
  const lines = await setup();
  if (!hook) console.log(lines.join("\n"));
} catch (error) {
  const message = `setup failed: ${error instanceof Error ? error.message : String(error)}`;
  if (!hook) {
    console.error(message);
    process.exit(1);
  }
  console.log(`${message}\nRun \`bun scripts/setup.ts\` to see the full error.`);
}
