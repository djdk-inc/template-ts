import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";

export type Selection = "documents" | "partial" | "full";
export type Step = { name: string; cmd: string[] };
export type Range = [base: string, head: string];
export type Plan = { changed: string[]; selection: Selection; steps: Step[] };
type Result = Step & { code: number; seconds: number; log: string };

const LOG_DIR = "work/gate";
const TIMINGS = "work/test-timings.json";
const BUDGET = /perf|budget/;
const DOCS = /(\.md$|^LICENSE$|^docs\/)/;
const UNIT = /^tests\/unit\/.+\.test\.ts$/;
const SPEC = /^tests\/e2e\/.+\.spec\.ts$/;
const CONFORMANCE = /^tests\/conformance\/.+\.test\.ts$/;
const EVALS = /^evals\//;
const NULL_SHA = /^0+$/;
const JOBS = process.env.TEST_JOBS ?? String(availableParallelism());
export const BUNX = ["bunx", "--no-install"];
const GITLEAKS = ["node_modules/.bin/gitleaks", "git", "--redact", "--no-banner", "."];

export const SETUP: Step[] = [
  { name: "sync", cmd: ["bun", "install", "--frozen-lockfile"] },
  { name: "setup", cmd: ["bun", "scripts/setup.ts", "--binaries"] }
];

function git(args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString().trim();
}

function lines(text: string): string[] {
  return text.split("\n").filter((l) => l.length > 0);
}

export function defaultBase(): string {
  try {
    return git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]) || "origin/main";
  } catch {
    return "origin/main";
  }
}

export function pushedRanges(stdin: string, fallback: string): Range[] | null {
  const ranges: Range[] = [];
  for (const line of lines(stdin)) {
    const parts = line.split(/\s+/);
    if (parts.length !== 4) return null;
    const [, local, , remote] = parts as [string, string, string, string];
    if (NULL_SHA.test(local)) continue;
    ranges.push([NULL_SHA.test(remote) ? fallback : remote, local]);
  }
  return ranges;
}

export function changedFiles(ranges: Range[] | null): string[] | null {
  if (ranges === null) return null;
  let committed: string[];
  try {
    committed = ranges.flatMap(([base, head]) => lines(git(["diff", "--name-only", `${base}...${head}`])));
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

function check(ranges: Range[]): Step {
  return { name: "check", cmd: ["bun", "scripts/check.ts", ...ranges.flatMap(([base, head]) => ["--diff", `${base}...${head}`])] };
}

function lint(files: string[]): Step {
  return { name: "lint", cmd: [...BUNX, "biome", "ci", "--no-errors-on-unmatched", ...(files.length > 0 ? files : ["."])] };
}

const typecheck: Step = { name: "typecheck", cmd: [...BUNX, "tsc", "-p", "."] };
const conformance: Step = { name: "conformance", cmd: ["bun", "test", `--parallel=${JOBS}`, "./tests/conformance"] };
const evals: Step = { name: "evals", cmd: ["bun", "evals/run.ts"] };
const gitleaks: Step = { name: "gitleaks", cmd: GITLEAKS };
const audit: Step = { name: "audit", cmd: ["bun", "audit", "--prod"] };

function astGrep(files: string[]): Step {
  return { name: "ast-grep", cmd: [...BUNX, "ast-grep", "scan", ...(files.length > 0 ? files : ["--no-ignore", "hidden"])] };
}

function e2e(specs: string[]): Step {
  return { name: "e2e", cmd: ["sh", "-c", `bun scripts/build.ts && bunx --no-install playwright test ${specs.join(" ")}`.trim()] };
}

function fullPlan(changed: string[], ranges: Range[]): Plan {
  const unit: Step = { name: "unit", cmd: ["bun", "scripts/gate.ts", "unit"] };
  return {
    changed,
    selection: "full",
    steps: [check(ranges), lint([]), typecheck, astGrep([]), conformance, unit, evals, e2e([]), gitleaks, audit]
  };
}

export function planFor(changed: string[] | null, full: boolean, ranges: Range[] = [], exists: (p: string) => boolean = existsSync): Plan {
  if (changed === null || full) return fullPlan(changed ?? [], ranges);
  const live = changed.filter((p) => !DOCS.test(p));
  if (live.length === 0) return { changed, selection: "documents", steps: [check(ranges), gitleaks] };
  if (live.some((p) => !classified(p))) return fullPlan(changed, ranges);
  const present = live.filter((p) => exists(p));
  const units = present.filter((p) => UNIT.test(p));
  const specs = present.filter((p) => SPEC.test(p));
  const sources = present.filter((p) => p.endsWith(".ts"));
  const steps = [check(ranges), lint(present), typecheck, astGrep(sources), conformance, gitleaks];
  if (units.length > 0) steps.push({ name: "unit", cmd: ["bun", "scripts/gate.ts", "unit", ...units] });
  if (live.some((p) => EVALS.test(p))) steps.push(evals);
  if (specs.length > 0) steps.push(e2e(specs));
  return { changed, selection: "partial", steps };
}

async function execute(step: Step): Promise<Result> {
  mkdirSync(LOG_DIR, { recursive: true });
  const log = path.join(LOG_DIR, `${step.name}.log`);
  const started = performance.now();
  let text: string;
  let code: number;
  try {
    const proc = Bun.spawn(step.cmd, { stdout: "pipe", stderr: "pipe" });
    const [out, err, exit] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    text = out + err;
    code = exit;
  } catch (error) {
    text = `${step.cmd[0]} cannot run, so the gate is red: ${error instanceof Error ? error.message : String(error)}\n`;
    code = 127;
  }
  writeFileSync(log, text);
  const seconds = (performance.now() - started) / 1000;
  console.log(`${code === 0 ? "PASS" : "FAIL"}  ${step.name.padEnd(12)} ${seconds.toFixed(1).padStart(6)}s  ${log}`);
  return { ...step, code, seconds, log };
}

function describe(plan: Plan): void {
  console.log(`${plan.changed.length} changed files`);
  console.log(`selection: ${plan.selection}`);
  for (const s of SETUP) console.log(`  first:      ${s.name} — ${s.cmd.join(" ")}`);
  for (const s of plan.steps) console.log(`  concurrent: ${s.name} — ${s.cmd.join(" ")}`);
}

async function budgetSeconds(): Promise<number> {
  const budgets = Bun.TOML.parse(await Bun.file("budgets.toml").text()) as { gate: { full_seconds: number } };
  return budgets.gate.full_seconds;
}

export function withoutBrowser(plan: Plan): Plan {
  return { ...plan, steps: plan.steps.filter((s) => s.name !== "e2e") };
}

export async function runGate(plan: Plan): Promise<boolean> {
  describe(plan);
  const started = performance.now();
  const done: Result[] = [];
  for (const step of SETUP) {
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
  const named = failed.length > 0 ? ` (failed: ${failed.map((r) => r.name).join(", ")})` : "";
  console.log(`gate ${green ? "GREEN" : "RED"}: ${done.length - failed.length}/${done.length} steps in ${wall.toFixed(1)}s${named}`);
  return green;
}

function unit(files: string[]): number {
  const all = files.length > 0 ? files : [...new Bun.Glob("tests/unit/**/*.test.ts").scanSync(".")].sort();
  const parallel = all.filter((f) => !BUDGET.test(f)).map((f) => `./${f}`);
  const serial = all.filter((f) => BUDGET.test(f)).map((f) => `./${f}`);
  mkdirSync(path.dirname(TIMINGS), { recursive: true });
  if (!existsSync(TIMINGS)) writeFileSync(TIMINGS, '{"version":1,"files":{}}\n');
  const batches: [string[], string[]][] = [
    [parallel, [`--parallel=${JOBS}`, `--timings=${TIMINGS}`, "--update-timings"]],
    [serial, []]
  ];
  for (const [batch, extra] of batches) {
    if (batch.length === 0) continue;
    const r = Bun.spawnSync(["bun", "test", ...extra, ...batch], { stdout: "inherit", stderr: "inherit" });
    if (r.exitCode !== 0) return r.exitCode;
  }
  return 0;
}

const SANDBOX_BROWSER = "Chromium cannot start inside the macOS sandbox (bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer: Permission denied)";

async function rangesFor(args: string[]): Promise<Range[] | null> {
  const fallback = defaultBase();
  if (args.includes("--pre-push")) {
    const stdin = process.stdin.isTTY ? "" : await Bun.stdin.text();
    return stdin.trim() ? pushedRanges(stdin, fallback) : [[fallback, "HEAD"]];
  }
  const at = args.indexOf("--base");
  return [[at >= 0 ? (args[at + 1] ?? fallback) : (process.env.GATE_BASE ?? fallback), "HEAD"]];
}

async function main(argv: string[]): Promise<number> {
  const [mode, ...rest] = argv;
  if (mode === "unit") return unit(rest);
  const ranges = await rangesFor(argv);
  const plan = planFor(changedFiles(ranges), argv.includes("--full"), ranges ?? [[defaultBase(), "HEAD"]]);
  if (argv.includes("--dry-run")) {
    describe(plan);
    return 0;
  }
  const sandboxed = process.env.SANDBOX_RUNTIME === "1" && plan.steps.some((s) => s.name === "e2e");
  if (sandboxed && !argv.includes("--pre-push")) {
    describe(plan);
    console.error(`gate stopped: ${SANDBOX_BROWSER}.\nRerun this exact command alone outside the sandbox.`);
    return 2;
  }
  if (sandboxed) console.log(`SKIP  e2e          ${SANDBOX_BROWSER}; an unsandboxed push or land runs it`);
  const green = await runGate(sandboxed ? withoutBrowser(plan) : plan);
  if (green && argv.includes("--pre-push") && plan.selection !== "documents") {
    Bun.spawnSync(["sh", "-c", "bun scripts/build.ts && bun scripts/preview.ts --after-gate"], { stdout: "inherit", stderr: "inherit" });
  }
  return green ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
