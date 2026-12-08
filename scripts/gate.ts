import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, homedir } from "node:os";
import path from "node:path";

export type Selection = "documents" | "partial" | "full";
export type Step = { name: string; cmd: string[]; env?: Record<string, string> };
export type Plan = { changed: string[]; selection: Selection; steps: Step[] };
type Result = Step & { code: number; seconds: number; log: string };

const LOG_DIR = "work/gate";
const TIMINGS = "work/test-timings.json";
const PERF = /perf|budget/;
const DOCS = /(\.md$|^LICENSE$|^docs\/)/;
const UNIT = /^tests\/unit\/.+\.test\.ts$/;
const SPEC = /^tests\/e2e\/.+\.spec\.ts$/;
const CONFORMANCE = /^tests\/conformance\/.+\.test\.ts$/;
const EVALS = /^evals\//;
export const SEMGREP_RULES = "tools/semgrep.yml";
export const OWNER_RULES = path.join(homedir(), ".config", "semgrep", "owner.yml");
export const COMMITS = `${LOG_DIR}/commits.txt`;
const COMMIT_FORMAT = "author: %an <%ae>%ncommitter: %cn <%ce>%n%B%n";
const SEMGREP = ["uvx", "--from", "semgrep==1.187.0", "semgrep", "scan", "--error", "--metrics=off", "--disable-version-check", "--quiet"];
export const STEP_ENV = {
  SEMGREP_SETTINGS_FILE: "work/semgrep/settings.yml",
  SEMGREP_LOG_FILE: "work/semgrep/semgrep.log",
  SEMGREP_VERSION_CACHE_PATH: "work/semgrep/version",
  UV_TOOL_DIR: "work/uv-tools"
};

function git(args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString().trim();
}

function lines(text: string): string[] {
  return text.split("\n").filter((l) => l.length > 0);
}

export function changedFiles(base: string): string[] | null {
  let committed: string[];
  try {
    committed = lines(git(["diff", "--name-only", `${base}...HEAD`]));
  } catch {
    return null;
  }
  const working = lines(git(["diff", "--name-only", "HEAD"]));
  const untracked = lines(git(["ls-files", "--others", "--exclude-standard"]));
  return [...new Set([...committed, ...working, ...untracked])].sort();
}

function classified(p: string): boolean {
  return UNIT.test(p) || SPEC.test(p) || CONFORMANCE.test(p) || EVALS.test(p);
}

const check: Step = { name: "check", cmd: ["bun", "scripts/check.ts"] };
const typecheck: Step = { name: "typecheck", cmd: ["bunx", "tsc", "-p", "."] };
const JOBS = process.env.TEST_JOBS ?? String(availableParallelism());
const setup: Step = { name: "setup", cmd: ["bun", "scripts/setup.ts"] };
const conformance: Step = { name: "conformance", cmd: ["bun", "test", `--parallel=${JOBS}`, "./tests/conformance"] };
const evals: Step = { name: "evals", cmd: ["bun", "evals/run.ts"] };

function astGrep(files: string[]): Step {
  return { name: "ast-grep", cmd: ["bunx", "ast-grep", "scan", ...files] };
}

function e2e(specs: string[]): Step {
  return { name: "e2e", cmd: ["sh", "-c", `bun scripts/build.ts && bunx playwright test ${specs.join(" ")}`.trim()] };
}

function shown(file: string): string {
  return file.startsWith(`${homedir()}/`) ? `~/${path.relative(homedir(), file)}` : file;
}

export function semgrep(paths: string[], owner = OWNER_RULES): Step {
  const own = existsSync(owner) ? ["--config", owner] : [];
  return { name: "semgrep", cmd: [...SEMGREP, "--config", SEMGREP_RULES, ...own, ...paths], env: STEP_ENV };
}

export function skipped(owner = OWNER_RULES): string[] {
  return existsSync(owner) ? [] : [`owner rules — none at ${shown(owner)}`];
}

export function pushedCommits(base: string, head = "HEAD"): string {
  try {
    return git(["log", `--format=${COMMIT_FORMAT}`, `${base}..${head}`]);
  } catch {
    return git(["log", `--format=${COMMIT_FORMAT}`, head]);
  }
}

export function commitRecord(base: string, record = COMMITS): string {
  mkdirSync(path.dirname(record), { recursive: true });
  writeFileSync(record, pushedCommits(base));
  return record;
}

function identity(paths: string[], base: string): Step {
  return semgrep([...paths, commitRecord(base)]);
}

export function planFor(changed: string[] | null, full: boolean, base = "origin/main"): Plan {
  if (changed === null || full) {
    return {
      changed: changed ?? [],
      selection: "full",
      steps: [check, typecheck, astGrep([]), conformance, { name: "unit", cmd: ["bun", "scripts/gate.ts", "unit"] }, evals, e2e([]), identity(["."], base)]
    };
  }
  const files = changed.filter((p) => existsSync(p));
  const live = changed.filter((p) => !DOCS.test(p));
  if (live.length === 0) return { changed, selection: "documents", steps: [identity(files, base)] };
  if (live.some((p) => !classified(p))) return { ...planFor(changed, true, base), changed };
  const present = live.filter((p) => existsSync(p));
  const units = present.filter((p) => UNIT.test(p));
  const specs = present.filter((p) => SPEC.test(p));
  const steps: Step[] = [check, typecheck, astGrep(present.filter((p) => p.endsWith(".ts"))), conformance, identity(files, base)];
  if (units.length > 0) steps.push({ name: "unit", cmd: ["bun", "scripts/gate.ts", "unit", ...units] });
  if (live.some((p) => EVALS.test(p))) steps.push(evals);
  if (specs.length > 0) steps.push(e2e(specs));
  return { changed, selection: "partial", steps };
}

async function run(step: Step): Promise<[string, string, number]> {
  if (Bun.which(step.cmd[0] as string) === null) return ["", `${step.cmd[0]} is not on PATH: ${step.name} cannot run, so the gate is red\n`, 127];
  const proc = Bun.spawn(step.cmd, { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...step.env } });
  return Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
}

async function execute(step: Step): Promise<Result> {
  mkdirSync(LOG_DIR, { recursive: true });
  const log = path.join(LOG_DIR, `${step.name}.log`);
  const started = performance.now();
  const [out, err, code] = await run(step);
  writeFileSync(log, out + err);
  const seconds = (performance.now() - started) / 1000;
  console.log(`${code === 0 ? "PASS" : "FAIL"}  ${step.name.padEnd(12)} ${seconds.toFixed(1).padStart(6)}s  ${log}`);
  return { ...step, code, seconds, log };
}

function describe(plan: Plan): void {
  console.log(`${plan.changed.length} changed files`);
  console.log(`selection: ${plan.selection}`);
  for (const s of plan.steps) console.log(`  concurrent: ${s.name} — ${s.cmd.join(" ")}`);
  for (const line of skipped()) console.log(`  skipped:    ${line}`);
}

async function budgetSeconds(): Promise<number> {
  const budgets = Bun.TOML.parse(await Bun.file("budgets.toml").text()) as { gate: { full_seconds: number } };
  return budgets.gate.full_seconds;
}

export function withoutBrowser(plan: Plan): Plan {
  return { ...plan, steps: plan.steps.filter((s) => s.name !== "e2e") };
}

export async function runGate(plan: Plan, prelude: Step[] = []): Promise<boolean> {
  describe(plan);
  const started = performance.now();
  const done: Result[] = [];
  for (const step of plan.steps.length > 0 ? prelude : []) {
    done.push(await execute(step));
    if (done.at(-1)?.code !== 0) break;
  }
  if (done.every((r) => r.code === 0)) {
    if (plan.steps.some((s) => s.name === "e2e")) rmSync("test-results", { recursive: true, force: true });
    done.push(...(await Promise.all(plan.steps.map(execute))));
  }
  const wall = (performance.now() - started) / 1000;
  const failed = done.filter((r) => r.code !== 0);
  for (const r of failed) console.log(`--- ${r.name} (${r.log})\n${(await Bun.file(r.log).text()).split("\n").slice(-25).join("\n")}`);
  const limit = await budgetSeconds();
  const over = plan.selection === "full" && wall > limit;
  if (over) console.log(`FAIL  budget gate.full_seconds: ${wall.toFixed(1)}s > ${limit}s (budgets.toml)`);
  const green = failed.length === 0 && !over;
  console.log(`gate ${green ? "GREEN" : "RED"}: ${done.length - failed.length}/${done.length} steps in ${wall.toFixed(1)}s`);
  return green;
}

function unit(files: string[]): number {
  const all = files.length > 0 ? files : [...new Bun.Glob("tests/unit/**/*.test.ts").scanSync(".")].sort();
  const parallel = all.filter((f) => !PERF.test(f)).map((f) => `./${f}`);
  const serial = all.filter((f) => PERF.test(f)).map((f) => `./${f}`);
  mkdirSync(path.dirname(TIMINGS), { recursive: true });
  if (!existsSync(TIMINGS)) writeFileSync(TIMINGS, '{"version":1,"files":{}}\n');
  for (const [files, extra] of [[parallel, [`--parallel=${JOBS}`, `--timings=${TIMINGS}`, "--update-timings"]], [serial, []]] as const) {
    if (files.length === 0) continue;
    const r = Bun.spawnSync(["bun", "test", ...extra, ...files], { stdout: "inherit", stderr: "inherit" });
    if (r.exitCode !== 0) return r.exitCode;
  }
  return 0;
}

const SANDBOX_BROWSER =
  "Chromium cannot start inside the macOS sandbox (bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer: Permission denied)";

if (import.meta.main) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "unit") process.exit(unit(rest));
  const args = mode === undefined ? [] : [mode, ...rest];
  const at = args.indexOf("--base");
  const base = at >= 0 ? (args[at + 1] ?? "origin/main") : (process.env.GATE_BASE ?? "origin/main");
  const plan = planFor(changedFiles(base), args.includes("--full"), base);
  console.log(`base: ${args.includes("--full") ? "(full run)" : base}`);
  const sandboxed = process.env.SANDBOX_RUNTIME === "1" && plan.steps.some((s) => s.name === "e2e");
  if (args.includes("--dry-run")) {
    describe(plan);
  } else if (args.includes("--pre-push")) {
    if (sandboxed) console.log(`SKIP  e2e          ${SANDBOX_BROWSER}; an unsandboxed push or land runs it`);
    process.exit((await runGate(sandboxed ? withoutBrowser(plan) : plan, [setup])) ? 0 : 1);
  } else if (sandboxed) {
    describe(plan);
    console.error(
      `gate stopped: ${SANDBOX_BROWSER}.\n` +
        "Rerun this exact command alone outside the sandbox: no pipe, redirect, `rm` or `&&`. The gate logs each step to work/gate/ and summarizes failures itself."
    );
    process.exit(2);
  } else {
    process.exit((await runGate(plan)) ? 0 : 1);
  }
}
