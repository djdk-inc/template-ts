import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

interface Options {
  register: string | null;
  remove: boolean;
}

function git(args: string[], cwd: string): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed\n${result.stderr.toString().trim()}`);
  }
  return result.stdout.toString().trim();
}

function runGate(cwd: string): void {
  const result = Bun.spawnSync(["bun", "run", "test"], { cwd, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) {
    throw new Error(`gate failed: bun run test exited ${result.exitCode}`);
  }
}

function parseArgs(argv: string[]): Options {
  const options: Options = { register: null, remove: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--register") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error("--register needs a file path");
      options.register = value;
      i += 1;
    } else if (arg === "--remove") {
      options.remove = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function insertRegister(mainRoot: string, registerPath: string): void {
  const productPath = path.join(mainRoot, "PRODUCT.md");
  const product = readFileSync(productPath, "utf8");
  if (/^<{7}|^>{7}/m.test(product)) {
    throw new Error("PRODUCT.md contains merge-conflict markers; fix it before landing");
  }
  let highest = 0;
  for (const match of product.matchAll(/^### FR-(\d+):/gm)) {
    const digits = match[1];
    if (digits !== undefined) highest = Math.max(highest, Number(digits));
  }
  const label = `FR-${String(highest + 1).padStart(3, "0")}`;
  const block = readFileSync(registerPath, "utf8").trim();
  if (!block.includes("FR-NNN")) {
    throw new Error("the register file must contain FR-NNN where the allocated number goes");
  }
  const queueAt = product.indexOf("### Queue");
  if (queueAt < 0) throw new Error("PRODUCT.md has no ### Queue section");
  const rest = product.slice(queueAt);
  const nextHeading = rest.indexOf("\n## ", 1);
  const insertAt = nextHeading < 0 ? product.length : queueAt + nextHeading;
  const tail = product.slice(insertAt);
  const updated =
    product.slice(0, insertAt).trimEnd() +
    `\n\n${block.replaceAll("FR-NNN", label)}\n` +
    (tail.length > 0 ? `\n${tail.trimStart()}` : "");
  writeFileSync(productPath, updated.endsWith("\n") ? updated : `${updated}\n`);
  git(["add", "PRODUCT.md"], mainRoot);
  git(["commit", "-m", `land: register ${label}`], mainRoot);
  console.log(`registered ${label} in PRODUCT.md`);
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const workRoot = git(["rev-parse", "--show-toplevel"], process.cwd());
  const branch = git(["branch", "--show-current"], workRoot);
  if (!branch.startsWith("work/")) {
    throw new Error(`land runs from a work/* branch, not ${branch === "" ? "(detached HEAD)" : branch}`);
  }
  if (git(["status", "--porcelain"], workRoot).length > 0) {
    throw new Error("the workstream worktree is dirty: commit its changes first");
  }
  const rawCommon = git(["rev-parse", "--git-common-dir"], workRoot);
  const commonDir = path.isAbsolute(rawCommon) ? rawCommon : path.resolve(workRoot, rawCommon);
  const mainRoot = path.dirname(commonDir);
  if (mainRoot === workRoot) {
    throw new Error("this is the main worktree; land runs from the workstream worktree");
  }
  if (git(["status", "--porcelain"], mainRoot).length > 0) {
    throw new Error("the main worktree is dirty: landing needs it clean");
  }
  const lockDir = path.join(commonDir, "land.lock");
  if (existsSync(lockDir)) {
    throw new Error(`another landing holds ${lockDir}; if it is stale, remove it and retry`);
  }
  mkdirSync(lockDir);
  try {
    const origin = git(["remote"], mainRoot).split("\n").includes("origin");
    if (origin) git(["fetch", "origin"], mainRoot);
    git(["checkout", "main"], mainRoot);
    if (origin) git(["merge", "--ff-only", "origin/main"], mainRoot);
    const before = git(["rev-parse", "HEAD"], mainRoot);
    const rebase = Bun.spawnSync(["git", "rebase", "main"], { cwd: workRoot, stdout: "pipe", stderr: "pipe" });
    if (rebase.exitCode !== 0) {
      Bun.spawnSync(["git", "rebase", "--abort"], { cwd: workRoot });
      throw new Error(
        `rebase onto main conflicted; the conflict is the workstream's to resolve in its own worktree\n${rebase.stderr.toString().trim()}`
      );
    }
    git(["merge", "--ff-only", branch], mainRoot);
    try {
      if (options.register !== null) insertRegister(mainRoot, options.register);
      runGate(mainRoot);
    } catch (error) {
      git(["reset", "--hard", before], mainRoot);
      throw error;
    }
    if (origin) {
      git(["push", "origin", "main"], mainRoot);
      const remote = git(["ls-remote", "origin", "refs/heads/main"], mainRoot).split(/\s+/)[0];
      const local = git(["rev-parse", "HEAD"], mainRoot);
      if (remote !== local) {
        throw new Error(`push did not land: remote main is ${remote ?? "(none)"}, local is ${local}`);
      }
    }
    console.log(`landed ${branch} on main${origin ? " (push verified by read-back)" : ""}`);
    if (options.remove) {
      git(["worktree", "remove", workRoot], mainRoot);
      git(["branch", "-d", branch], mainRoot);
      console.log(`removed worktree ${workRoot} and branch ${branch}`);
    }
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(`land: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
