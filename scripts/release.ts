import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

interface Options {
  bump: "patch" | "minor";
  notes: string | null;
  dryRun: boolean;
}

function git(args: string[], cwd: string): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed\n${result.stderr.toString().trim()}`);
  }
  return result.stdout.toString().trim();
}

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, { cwd, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) {
    throw new Error(`${command.join(" ")} exited ${result.exitCode}`);
  }
}

function parseArgs(argv: string[]): Options {
  const options: Options = { bump: "patch", notes: null, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--bump") {
      const value = argv[i + 1];
      if (value !== "patch" && value !== "minor") {
        throw new Error("--bump takes patch or minor; x is a named release only the owner cuts");
      }
      options.bump = value;
      i += 1;
    } else if (arg === "--notes") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error("--notes needs a file path");
      options.notes = value;
      i += 1;
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const root = git(["rev-parse", "--show-toplevel"], process.cwd());
  const branch = git(["branch", "--show-current"], root);
  if (branch !== "main") {
    throw new Error(`releases are cut from main, not ${branch === "" ? "(detached HEAD)" : branch}`);
  }
  if (git(["status", "--porcelain"], root).length > 0) {
    throw new Error("working tree is dirty");
  }
  const origin = git(["remote"], root).split("\n").includes("origin");
  if (origin) {
    git(["fetch", "origin"], root);
    const remote = git(["ls-remote", "origin", "refs/heads/main"], root).split(/\s+/)[0];
    const local = git(["rev-parse", "HEAD"], root);
    if (remote !== local) {
      throw new Error(`HEAD (${local}) differs from origin/main (${remote ?? "(none)"}): land or pull first`);
    }
  }
  const pkgPath = path.join(root, "package.json");
  const pkgRaw = readFileSync(pkgPath, "utf8");
  const pkg = JSON.parse(pkgRaw) as { name: string; version: string };
  const parts = pkg.version.split(".").map((part) => Number(part));
  const [x, y, z] = parts;
  if (parts.length !== 3 || x === undefined || y === undefined || z === undefined || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`package.json version is not x.y.z: ${pkg.version}`);
  }
  const next = options.bump === "minor" ? `${x}.${y + 1}.0` : `${x}.${y}.${z + 1}`;
  const tag = `v${next}`;
  if (git(["tag", "--list", tag], root).length > 0) {
    throw new Error(`tag ${tag} already exists locally`);
  }
  if (origin && git(["ls-remote", "--tags", "origin", tag], root).length > 0) {
    throw new Error(`tag ${tag} already exists on origin`);
  }
  console.log(`release plan: ${pkg.name} ${pkg.version} -> ${next} (${options.bump} bump), tag ${tag}`);
  if (options.dryRun) {
    console.log("dry run: nothing bumped, built, or published");
    return;
  }
  const bumped = pkgRaw.replace(`"version": "${pkg.version}"`, `"version": "${next}"`);
  if (bumped === pkgRaw) {
    throw new Error("could not find the version string in package.json");
  }
  writeFileSync(pkgPath, bumped);
  run(["bun", "scripts/build.ts"], root);
  run(["bun", "run", "test"], root);
  if (Bun.which("zip") === null) {
    throw new Error("zip not found on PATH; it stages the release artifact");
  }
  const artifact = path.join(root, "release", `${pkg.name}-${next}.zip`);
  mkdirSync(path.dirname(artifact), { recursive: true });
  if (existsSync(artifact)) rmSync(artifact);
  run(["zip", "-r", artifact, "."], path.join(root, "dist"));
  git(["add", "package.json"], root);
  git(["commit", "-m", `release: ${tag} (${options.bump})`], root);
  git(["tag", "-a", tag, "-m", tag], root);
  if (origin) {
    git(["push", "origin", "main"], root);
    git(["push", "origin", tag], root);
    const remote = git(["ls-remote", "origin", "refs/heads/main"], root).split(/\s+/)[0];
    const local = git(["rev-parse", "HEAD"], root);
    if (remote !== local) {
      throw new Error(`push did not land: remote main is ${remote ?? "(none)"}, local is ${local}`);
    }
  }
  const ghArgs = ["release", "create", tag, artifact, "--title", tag];
  if (options.notes !== null) {
    ghArgs.push("--notes-file", options.notes);
  } else {
    ghArgs.push("--generate-notes");
  }
  run(["gh", ...ghArgs], root);
  const view = Bun.spawnSync(["gh", "release", "view", tag, "--json", "url", "--jq", ".url"], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (view.exitCode !== 0) {
    throw new Error(`release ${tag} was created but could not be read back`);
  }
  console.log(`released ${tag}: ${view.stdout.toString().trim()}`);
}

try {
  main();
} catch (error) {
  console.error(`release: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
