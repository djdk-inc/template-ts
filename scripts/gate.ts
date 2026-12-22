import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";

type Step = { name: string; cmd: string[] };
type Result = Step & { code: number; log: string };

const LOG_DIR = "work/gate";
const TIMINGS = "work/test-timings.json";
const BUDGET = /perf|budget/;
const JOBS = process.env.TEST_JOBS ?? String(availableParallelism());
const BUNX = ["bunx", "--no-install"];
const SANDBOX_BROWSER = "Chromium cannot start inside the macOS sandbox (bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer: Permission denied)";

const FIRST: Step[] = [
  { name: "sync", cmd: ["bun", "install", "--frozen-lockfile"] },
  { name: "setup", cmd: ["bun", "scripts/setup.ts", "--no-sync"] }
];

const STEPS: Step[] = [
  { name: "lint", cmd: [...BUNX, "biome", "ci", "--no-errors-on-unmatched", "."] },
  { name: "typecheck", cmd: [...BUNX, "tsc", "-p", "."] },
  { name: "ast-grep", cmd: [...BUNX, "ast-grep", "scan", "--no-ignore", "hidden"] },
  { name: "conformance", cmd: ["bun", "test", `--parallel=${JOBS}`, "./tests/conformance"] },
  { name: "unit", cmd: ["bun", "scripts/gate.ts", "unit"] },
  { name: "evals", cmd: ["bun", "evals/run.ts"] },
  { name: "e2e", cmd: ["sh", "-c", "bun scripts/build.ts && bunx --no-install playwright test"] },
  { name: "audit", cmd: ["bun", "audit", "--prod"] }
];

function defaultBase(): string {
  const r = Bun.spawnSync(["git", "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { stdout: "pipe", stderr: "pipe" });
  return r.stdout.toString().trim() || "origin/main";
}

function run(command: string[]): number {
  return Bun.spawnSync(command, { stdout: "inherit", stderr: "inherit" }).exitCode;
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
    const code = run(["bun", "test", ...extra, ...batch]);
    if (code !== 0) return code;
  }
  return 0;
}

async function execute(step: Step): Promise<Result> {
  mkdirSync(LOG_DIR, { recursive: true });
  const log = path.join(LOG_DIR, `${step.name}.log`);
  const started = performance.now();
  const proc = Bun.spawn(step.cmd, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  writeFileSync(log, out + err);
  console.log(`${code === 0 ? "PASS" : "FAIL"}  ${step.name.padEnd(12)} ${((performance.now() - started) / 1000).toFixed(1).padStart(6)}s  ${log}`);
  return { ...step, code, log };
}

async function all(): Promise<number> {
  const sandboxed = process.env.SANDBOX_RUNTIME === "1";
  if (sandboxed) console.log(`SKIP  e2e          ${SANDBOX_BROWSER}; an unsandboxed push or land runs it`);
  const done: Result[] = [];
  for (const step of FIRST) {
    done.push(await execute(step));
    if (done.at(-1)?.code !== 0) break;
  }
  if (done.every((r) => r.code === 0)) {
    rmSync("test-results", { recursive: true, force: true });
    done.push(...(await Promise.all(STEPS.filter((s) => !(sandboxed && s.name === "e2e")).map(execute))));
  }
  const failed = done.filter((r) => r.code !== 0);
  for (const r of failed) console.log(`--- ${r.name} (${r.log})\n${(await Bun.file(r.log).text()).split("\n").slice(-25).join("\n")}`);
  if (failed.length > 0) return 1;
  run(["sh", "-c", "bun scripts/build.ts && bun scripts/preview.ts --after-gate"]);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [mode, ...rest] = argv;
  if (mode === "unit") return unit(rest);
  if (mode === "tree") return run(["bun", "scripts/check.ts", "--diff", `${defaultBase()}...HEAD`]);
  return all();
}

process.exit(await main(process.argv.slice(2)));
