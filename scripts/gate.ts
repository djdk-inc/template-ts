import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const log = path.join(root, "work", "gate.log");
const steps = ["check", "typecheck", "test:unit", "evals", "test:e2e"];
const tailLines = 25;

if (process.env.SANDBOX_RUNTIME === "1") {
  console.error(
    "gate stopped: the browser steps need Chromium, which cannot start inside the macOS sandbox.\n" +
      "Rerun exactly `bun run test` outside the sandbox: alone, with no pipe, redirect, `rm` or `&&`. The gate logs to work/gate.log and summarizes each step itself."
  );
  process.exit(2);
}

mkdirSync(path.dirname(log), { recursive: true });
writeFileSync(log, `gate ${new Date().toISOString()}\n`);
rmSync(path.join(root, "test-results"), { recursive: true, force: true });

const started = performance.now();
for (const step of steps) {
  const stepStarted = performance.now();
  const result = Bun.spawnSync(["bun", "run", step], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, FORCE_COLOR: "0" }
  });
  const output = `${result.stdout.toString()}${result.stderr.toString()}`;
  appendFileSync(log, `\n== ${step} (exit ${result.exitCode})\n${output}`);
  const seconds = ((performance.now() - stepStarted) / 1000).toFixed(1);
  if (result.exitCode !== 0) {
    const shown = process.env.CI ? output : output.trimEnd().split("\n").slice(-tailLines).join("\n");
    console.error(`✗ ${step} (${seconds}s)\n${shown}\n\ngate failed at ${step}; full output: work/gate.log`);
    process.exit(1);
  }
  console.log(`✓ ${step} (${seconds}s)`);
}

console.log(`gate passed in ${((performance.now() - started) / 1000).toFixed(1)}s; full output: work/gate.log`);
