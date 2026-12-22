import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export enum State {
  Landed = 0,
  NoTrunk = 1,
  NoBranch = 2,
  Uncommitted = 3,
  GateRed = 4,
  NotPushed = 5,
  NotLanded = 6,
  Ungated = 7,
  LeftBehind = 8,
  Usage = 64
}

export type Landing = {
  trunk: string | null;
  tip: string | null;
  local: string | null;
  pushed: string | null;
  worktrees: string[];
  dirty: string[];
  gated: boolean;
  onTrunk: boolean;
};

export function stateOf(l: Landing): State {
  if (l.trunk === null) return State.NoTrunk;
  if (l.tip === null) return State.NoBranch;
  if (l.dirty.length > 0) return State.Uncommitted;
  if (!l.onTrunk) {
    if (!l.gated) return State.GateRed;
    return l.pushed !== l.tip ? State.NotPushed : State.NotLanded;
  }
  if (!l.gated) return State.Ungated;
  return l.worktrees.length > 0 || l.local || l.pushed ? State.LeftBehind : State.Landed;
}

function git(cwd: string, ...args: string[]): string | null {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 ? r.stdout.toString().trim() : null;
}

function records(dir: string, branch: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((sha) => ({ sha, fields: readFileSync(path.join(dir, sha), "utf8").trim().split(" ") }))
    .filter((r) => r.fields[1] === branch)
    .sort((a, b) => (a.fields[0] ?? "").localeCompare(b.fields[0] ?? ""))
    .map((r) => r.sha);
}

function onTrunk(cwd: string, trunk: string, tip: string): boolean {
  const cherry = git(cwd, "cherry", trunk, tip);
  if (cherry !== null && !cherry.split("\n").some((line) => line.startsWith("+"))) return true;
  const merged = git(cwd, "merge-tree", "--write-tree", trunk, tip);
  return merged !== null && merged === git(cwd, "rev-parse", `${trunk}^{tree}`);
}

export function observe(cwd: string, branch: string): Landing {
  const remote = (git(cwd, "remote") ?? "").split("\n")[0] || "origin";
  const head = git(cwd, "symbolic-ref", "--quiet", `refs/remotes/${remote}/HEAD`);
  const trunk = head ? git(cwd, "rev-parse", "--verify", head) : null;
  const local = git(cwd, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`);
  const pushed = git(cwd, "rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${branch}`);
  const gateDir = path.join(git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir") ?? "", "land", "gate");
  const tip = local ?? pushed ?? records(gateDir, branch).at(-1) ?? null;
  const trees = (git(cwd, "worktree", "list", "--porcelain") ?? "").split("\n\n").map((block) => ({
    dir: /^worktree (.+)$/m.exec(block)?.[1] ?? "",
    branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? ""
  }));
  const own = trees.filter((t) => t.branch === branch && t.dir);
  const main = trees[0]?.dir;
  return {
    trunk,
    tip,
    local,
    pushed,
    worktrees: own.map((t) => t.dir).filter((dir) => dir !== main),
    dirty: own.map((t) => t.dir).filter((dir) => (git(dir, "status", "--porcelain") ?? "") !== ""),
    gated: tip !== null && existsSync(path.join(gateDir, tip)),
    onTrunk: trunk !== null && tip !== null && onTrunk(cwd, trunk, tip)
  };
}

const NEXT: Record<State, string> = {
  [State.Landed]: "none",
  [State.NoTrunk]: "git remote set-head origin --auto",
  [State.NoBranch]: "commit, then git push -u origin HEAD",
  [State.Uncommitted]: "commit the changes",
  [State.GateRed]: "git push -u origin HEAD and fix what the gate reports",
  [State.NotPushed]: "git push -u origin HEAD",
  [State.NotLanded]: "land <branch>",
  [State.Ungated]: "the branch reached the trunk without a gate record; say how",
  [State.LeftBehind]: "remove the branch's worktree, local branch and pushed branch",
  [State.Usage]: "name the branch"
};

if (import.meta.main) {
  const cwd = process.cwd();
  const branch = process.argv[2] ?? git(cwd, "branch", "--show-current") ?? "";
  const trunkName = git(cwd, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")?.replace(/^origin\//, "");
  const state = !branch || branch === trunkName ? State.Usage : stateOf(observe(cwd, branch));
  console.log(`${state === State.Landed ? "PASS" : "FAIL"} land: ${branch || "(detached)"} ${State[state]}; next: ${NEXT[state]}`);
  process.exit(state);
}
