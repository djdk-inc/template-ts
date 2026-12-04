import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";

type Plan = { changed: string[]; steps: Step[]; after: Step[] };
type Step = { name: string; cmd: string[] };
type Result = Step & { code: number; seconds: number; log: string };

const LOG_DIR = "work/gate";
const TIMINGS = "work/test-timings.json";
const PERF = /perf|budget/;
const DOCS = /(\.md$|^LICENSE$|^docs\/)/;
const APP = /^(src\/|scripts\/|package\.json$|bun\.lock$|tsconfig\.json$|playwright\.config\.ts$|bunfig\.toml$|tests\/(support|fixtures)\/)/;

function git(args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString().trim();
}

function lines(text: string): string[] {
  return text.split("\n").filter((l) => l.length > 0);
}

export function changedFiles(base: string): string[] {
  const committed = lines(git(["diff", "--name-only", `${base}...HEAD`]));
  const working = lines(git(["diff", "--name-only", "HEAD"]));
  const untracked = lines(git(["ls-files", "--others", "--exclude-standard"]));
  return [...new Set([...committed, ...working, ...untracked])].sort();
}

export function planFor(changed: string[], full: boolean): Plan {
  const live = changed.filter((p) => !DOCS.test(p));
  const app = full || live.some((p) => APP.test(p));
  const units = live.filter((p) => p.startsWith("tests/unit/") && p.endsWith(".test.ts"));
  const specs = live.filter((p) => p.startsWith("tests/e2e/") && p.endsWith(".spec.ts"));
  const evals = app || live.some((p) => p.startsWith("evals/"));
  const steps: Step[] = [];
  if (live.length > 0) steps.push({ name: "check", cmd: ["bun", "scripts/check.ts"] });
  if (live.some((p) => p.endsWith(".ts"))) steps.push({ name: "typecheck", cmd: ["bunx", "tsc", "-p", "."] });
  if (app || units.length > 0) steps.push({ name: "unit", cmd: ["bun", "scripts/gate.ts", "unit", ...(app ? [] : units)] });
  if (evals) steps.push({ name: "evals", cmd: ["bun", "evals/run.ts"] });
  const after: Step[] = [];
  if (app || specs.length > 0) {
    after.push({ name: "e2e", cmd: ["sh", "-c", `bun scripts/build.ts && bunx playwright test ${app ? "" : specs.join(" ")}`] });
  }
  return { changed, steps, after };
}

async function execute(step: Step): Promise<Result> {
  mkdirSync(LOG_DIR, { recursive: true });
  const log = path.join(LOG_DIR, `${step.name}.log`);
  const started = performance.now();
  const proc = Bun.spawn(step.cmd, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  writeFileSync(log, out + err);
  const seconds = (performance.now() - started) / 1000;
  console.log(`${code === 0 ? "PASS" : "FAIL"}  ${step.name.padEnd(10)} ${seconds.toFixed(1).padStart(6)}s  ${log}`);
  return { ...step, code, seconds, log };
}

function describe(plan: Plan): void {
  console.log(`${plan.changed.length} changed files`);
  if (plan.steps.length + plan.after.length === 0) console.log("  nothing to run (documents only)");
  for (const s of plan.steps) console.log(`  concurrent: ${s.name} — ${s.cmd.join(" ")}`);
  for (const s of plan.after) console.log(`  after:      ${s.name} — ${s.cmd.join(" ")}`);
}

export async function runGate(plan: Plan): Promise<boolean> {
  describe(plan);
  const started = performance.now();
  const done = await Promise.all(plan.steps.map(execute));
  for (const step of plan.after) done.push(await execute(step));
  const failed = done.filter((r) => r.code !== 0);
  console.log(`gate ${failed.length === 0 ? "GREEN" : "RED"}: ${done.length - failed.length}/${done.length} steps in ${((performance.now() - started) / 1000).toFixed(1)}s`);
  for (const r of failed) console.log(`--- ${r.name} (${r.log})\n${(await Bun.file(r.log).text()).split("\n").slice(-25).join("\n")}`);
  return failed.length === 0;
}

function unit(files: string[]): number {
  const all = files.length > 0 ? files : [...new Bun.Glob("tests/unit/**/*.test.ts").scanSync(".")].sort();
  const parallel = all.filter((f) => !PERF.test(f)).map((f) => `./${f}`);
  const serial = all.filter((f) => PERF.test(f)).map((f) => `./${f}`);
  mkdirSync(path.dirname(TIMINGS), { recursive: true });
  if (!existsSync(TIMINGS)) writeFileSync(TIMINGS, '{"version":1,"files":{}}\n');
  const jobs = process.env.TEST_JOBS ?? String(availableParallelism());
  for (const [files, extra] of [[parallel, [`--parallel=${jobs}`, `--timings=${TIMINGS}`, "--update-timings"]], [serial, []]] as const) {
    if (files.length === 0) continue;
    const r = Bun.spawnSync(["bun", "test", ...extra, ...files], { stdout: "inherit", stderr: "inherit" });
    if (r.exitCode !== 0) return r.exitCode;
  }
  return 0;
}

if (import.meta.main) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "unit") process.exit(unit(rest));
  const args = mode === undefined ? [] : [mode, ...rest];
  const at = args.indexOf("--base");
  const base = at >= 0 ? (args[at + 1] ?? "origin/main") : "origin/main";
  const plan = planFor(changedFiles(base), args.includes("--full"));
  if (args.includes("--dry-run")) {
    describe(plan);
  } else {
    process.exit((await runGate(plan)) ? 0 : 1);
  }
}
