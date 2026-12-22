import { existsSync } from "node:fs";
import path from "node:path";

const TAG = "FR-RUN";

function run(command: string[]): string {
  const r = Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe", timeout: 120_000 });
  return r.exitCode === 0 ? r.stdout.toString().trim() : "";
}

const git = (...args: string[]): string => run(["git", ...args]);
const isAncestor = (commit: string, ref: string): boolean => Bun.spawnSync(["git", "merge-base", "--is-ancestor", commit, ref]).exitCode === 0;

function start(): void {
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  const remote = git("ls-remote", "--heads", "origin", branch) !== "";
  console.log(`${TAG} start branch=${branch} main=${git("rev-parse", "origin/main")} on_github=${remote ? "yes" : "no"}`);
}

function pushTimes(repo: string, branch: string): number[] {
  const out = run(["gh", "api", `repos/${repo}/activity?ref=refs/heads/${branch}&per_page=100`]);
  if (!out) return [];
  const rows = JSON.parse(out) as { activity_type: string; timestamp: string }[];
  return rows
    .filter((row) => row.activity_type === "push")
    .map((row) => Math.floor(Date.parse(row.timestamp) / 1000))
    .sort((a, b) => a - b);
}

function commits(): void {
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  git("fetch", "--quiet", "origin");
  const repo = git("remote", "get-url", "origin")
    .replace(/\.git$/, "")
    .split(/[/:]/)
    .slice(-2)
    .join("/");
  const pushes = pushTimes(repo, branch);
  const base = git("merge-base", "origin/main", "HEAD");
  for (const line of git("log", "--reverse", "--format=%H %ct", `${base}..HEAD`).split("\n").filter(Boolean)) {
    const [sha, made] = line.split(" ") as [string, string];
    const pushed = pushes.find((time) => time >= Number(made));
    console.log(
      `${TAG} commit ${sha} on_origin=${isAncestor(sha, `origin/${branch}`) ? "yes" : "no"} lag=${pushed === undefined ? "none" : pushed - Number(made)}`
    );
  }
  console.log(`${TAG} main local=${git("rev-parse", "main")} origin=${git("rev-parse", "origin/main")}`);
}

function cleanup(): void {
  commits();
  for (const file of git("ls-tree", "-r", "--name-only", "origin/main", "PRODUCT").split("\n").filter(Boolean)) console.log(`${TAG} tree ${file}`);
  const common = path.resolve(git("rev-parse", "--git-common-dir"));
  const root = path.dirname(common);
  const worktrees = git("worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length))
    .filter((tree) => path.resolve(tree) !== root);
  for (const candidate of [path.join(root, "work", "test-tmp"), path.join(root, "logs"), path.join(common, "land", "tree"), ...worktrees]) {
    if (existsSync(candidate)) console.log(`${TAG} intermediate ${candidate}`);
  }
}

const commands: Record<string, () => void> = { start, commits, cleanup };
const command = commands[process.argv[2] ?? ""];
if (!command) {
  console.error("usage: bun scripts/fr-run.ts start|commits|cleanup");
  process.exit(2);
}
command();
