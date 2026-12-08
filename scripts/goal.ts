import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const TEMPLATE = path.join(ROOT, "goals", "check.template.py");
const MARKER = "CONFIG: dict[str, object] = {}";
const NAME = /^[a-z0-9][a-z0-9-]*$/;
const SETUP = [["bun", "scripts/setup.ts"]];
const GATE = [["bun", "run", "test"]];
const USAGE = "usage: bun scripts/goal.ts new <name> [--outcome '<command>']... [--root <dir>]";

type Options = { name: string; root: string; outcomes: string[] };

function git(args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 ? r.stdout.toString().trim() : "";
}

function parse(argv: string[]): Options {
  const [command, name, ...rest] = argv;
  if (command !== "new" || name === undefined || !NAME.test(name)) throw new Error(USAGE);
  const options: Options = { name, root: path.join(homedir(), "workspace", "goal-checks"), outcomes: [] };
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (value === undefined) throw new Error(`${flag} needs a value\n${USAGE}`);
    if (flag === "--outcome") options.outcomes.push(value);
    else if (flag === "--root") options.root = path.resolve(value.replace(/^~(?=\/)/, homedir()));
    else throw new Error(`unknown argument: ${flag}\n${USAGE}`);
  }
  return options;
}

function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

function render(options: Options, taskId: string): string {
  const config = {
    name: taskId,
    repo: ROOT,
    remote: git(["remote", "get-url", "origin"]),
    branch: git(["branch", "--show-current"]),
    outcomes: options.outcomes,
    setup: SETUP,
    gate: GATE
  };
  const template = readFileSync(TEMPLATE, "utf8");
  if (template.split(MARKER).length !== 2) throw new Error(`${TEMPLATE} must hold the line ${MARKER} exactly once`);
  return template.replace(MARKER, `CONFIG: dict[str, object] = json.loads(${JSON.stringify(JSON.stringify(config))})`);
}

function main(): number {
  const options = parse(process.argv.slice(2));
  const taskId = `${options.name}-${stamp()}`;
  const dir = path.join(options.root, taskId);
  if (existsSync(dir)) throw new Error(`${dir} already exists`);
  mkdirSync(dir, { recursive: true });
  const checker = path.join(dir, "check.py");
  writeFileSync(checker, render(options, taskId));
  writeFileSync(`${checker}.sha256`, `${createHash("sha256").update(readFileSync(checker)).digest("hex")}  check.py\n`);
  const first = Bun.spawnSync(["python3", checker], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  process.stdout.write(first.stdout.toString());
  if (first.exitCode === 0) {
    console.log(`the outcome already holds: no work to do (${checker})`);
    return 1;
  }
  console.log(`\nfrozen and red first: ${checker}`);
  console.log(`/goal cd ${dir} && shasum -a 256 -c check.py.sha256 && python3 check.py exits 0`);
  console.log(`point the Stop hook at it: echo ${dir} > work/goal`);
  return 0;
}

try {
  process.exit(main());
} catch (error) {
  console.error(`goal: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
