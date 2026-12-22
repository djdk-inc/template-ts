import { existsSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Adapter, mine, report } from "./mine";
import { frVersions, productPath, projectRoot, settings, tracesDir } from "./record";
import { replay, resolveSpec } from "./replay";

const SAMPLE = 2;
const USAGE = [
  "Record, replay and mine traces. Guide: docs/traces.md",
  "  replay [dir] [--json] [--sample N | --all]",
  "  mine SOURCE --adapter module:function --out DIR",
  "  report [dir]"
].join("\n");

class UsageError extends Error {}

async function dispatch(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      sample: { type: "string" },
      all: { type: "boolean" },
      adapter: { type: "string" },
      out: { type: "string" }
    }
  });
  const [target] = positionals;
  const root = projectRoot();
  if (command === "replay") {
    const sample = Number(values.sample ?? SAMPLE);
    if (!Number.isInteger(sample) || sample < 1) throw new UsageError("--sample takes a whole number of at least 1");
    if (target !== undefined && !(existsSync(target) && statSync(target).isDirectory())) {
      throw new UsageError(`no traces folder at ${target}`);
    }
    const summary = await replay(target ?? tracesDir(root), {
      current: frVersions(productPath(root)),
      commands: settings(root).commands ?? {},
      sample: values.all ? null : sample,
      root
    });
    process.stdout.write(`${values.json ? JSON.stringify(summary.asJson(), null, 1) : summary.lines().join("\n")}\n`);
    return summary.exitCode();
  }
  if (command === "mine") {
    if (!target || !values.adapter || !values.out) throw new UsageError(USAGE);
    const { found } = await resolveSpec(values.adapter, root);
    const written = await mine(target, found as Adapter, values.out);
    process.stdout.write(`${[`mined ${written.length} runs into ${values.out}`, ...report(values.out)].join("\n")}\n`);
    return 0;
  }
  if (command === "report") {
    process.stdout.write(`${report(target ?? tracesDir(root)).join("\n")}\n`);
    return 0;
  }
  throw new UsageError(USAGE);
}

export async function cli(argv: string[]): Promise<number> {
  try {
    return await dispatch(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return error instanceof UsageError || (error instanceof TypeError && "code" in error) ? 2 : 1;
  }
}

if (import.meta.main) {
  process.exit(await cli(process.argv.slice(2)));
}
