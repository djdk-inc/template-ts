import { existsSync } from "node:fs";
import path from "node:path";

function git(args: string[], cwd: string): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed\n${result.stderr.toString().trim()}`);
  }
  return result.stdout.toString().trim();
}

function mainWorktreeRoot(cwd: string): string {
  const raw = git(["rev-parse", "--git-common-dir"], cwd);
  const commonDir = path.isAbsolute(raw) ? raw : path.resolve(cwd, raw);
  return path.dirname(commonDir);
}

function hasOrigin(root: string): boolean {
  return git(["remote"], root).split("\n").includes("origin");
}

function main(): void {
  const name = process.argv[2];
  if (name === undefined || !/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new Error("usage: bun scripts/worktree.ts <workstream-name> (lowercase letters, digits, dashes)");
  }
  const mainRoot = mainWorktreeRoot(process.cwd());
  const origin = hasOrigin(mainRoot);
  if (origin) git(["fetch", "origin"], mainRoot);
  const base = origin ? "origin/main" : "main";
  git(["rev-parse", "--verify", base], mainRoot);
  const branch = `work/${name}`;
  if (git(["branch", "--list", branch], mainRoot).length > 0) {
    throw new Error(`branch ${branch} already exists`);
  }
  const dir = path.join(path.dirname(mainRoot), `${path.basename(mainRoot)}-worktrees`, name);
  if (existsSync(dir)) {
    throw new Error(`worktree directory already exists: ${dir}`);
  }
  git(["worktree", "add", "-b", branch, dir, base], mainRoot);
  console.log(`branch: ${branch}`);
  console.log(`worktree: ${dir}`);
  console.log("next: cd into the worktree and run bun scripts/setup.ts there");
}

try {
  main();
} catch (error) {
  console.error(`worktree: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
