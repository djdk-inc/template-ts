import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FORMAT, frId, plain } from "./record";
import { flatten, type Json, type JsonObject, keyId, placeholdersIn, Redactor, traceKey } from "./redact";
import { frOrder, isObject, load, malformed, polarityOf, traceFiles } from "./replay";

const TRACE_FIELDS = ["inputs", "reads", "calls", "clock", "outcome", "result", "stdout", "error"];
const EMPTY: JsonObject = { inputs: {}, reads: [], calls: [], clock: [], stdout: "" };
const NOTHING_KEPT = "the run kept no reads or calls";

export type Mined = {
  name: string;
  command: string;
  polarity: "positive" | "negative";
  why: string;
  frs?: Record<string, number>;
  trace?: Record<string, unknown> | null;
  why_not?: string | null;
  started?: string;
};

export type Adapter = (source: string) => Iterable<Mined> | AsyncIterable<Mined>;

function document(item: Mined): JsonObject {
  const redactor = new Redactor();
  const body = item.trace ? (plain(item.trace) as JsonObject) : null;
  const fields: JsonObject = {};
  for (const key of TRACE_FIELDS) {
    if (key !== "outcome" && body && key in body) fields[key] = redactor.value(body[key] as Json);
  }
  const found: JsonObject = {
    format: FORMAT,
    run: redactor.label(item.name),
    command: item.command,
    started: item.started ?? "",
    build: "mined",
    frs: Object.fromEntries(Object.entries(item.frs ?? {}).map(([fr, version]) => [frId(fr), version])),
    mined: { polarity: item.polarity, why: redactor.label(item.why) }
  };
  if (body) {
    for (const key of TRACE_FIELDS) {
      const value = key === "outcome" ? (body[key] ?? null) : (fields[key] ?? EMPTY[key] ?? null);
      found[key] = key === "outcome" ? value : redactor.value(value);
    }
  } else {
    found.replayable = false;
    found.why_not = redactor.label(item.why_not || NOTHING_KEPT);
    found.outcome = item.polarity === "positive" ? "ok" : "fail";
  }
  found.run = redactor.label(item.name);
  if (!body) found.why_not = redactor.label(item.why_not || NOTHING_KEPT);
  found.mined = { polarity: item.polarity, why: redactor.label(item.why) };
  found.redacted = { ...redactor.counts };
  const key = traceKey(true);
  if (key) {
    found.key_id = keyId(key);
    found.digests = redactor.digests(key, placeholdersIn(flatten(found)));
  }
  return found;
}

function checked(item: unknown, index: number): Mined {
  const found = item as Partial<Mined> | null;
  if (!found || [found.name, found.command, found.polarity, found.why].some((v) => typeof v !== "string")) {
    throw new Error(`run ${index} from the adapter lacks name, command, polarity or why; nothing was written`);
  }
  return found as Mined;
}

export async function mine(source: string, adapter: Adapter, out: string): Promise<string[]> {
  const made: [string, JsonObject][] = [];
  const seen = new Set<string>();
  let index = 0;
  for await (const found of adapter(source)) {
    index += 1;
    const item = checked(found, index);
    if (seen.has(item.name)) {
      throw new Error(`the adapter yielded run ${index} under a name it already used; nothing was written`);
    }
    seen.add(item.name);
    const built = document(item);
    const slug = String(built.run)
      .replace(/[^\p{L}\p{N}_.-]+/gu, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80);
    made.push([`${String(index).padStart(5, "0")}-${slug || "run"}.json`, built]);
  }
  mkdirSync(out, { recursive: true });
  for (const old of traceFiles(out)) {
    if (load(old)?.build === "mined") rmSync(old);
  }
  return made.map(([name, built]) => {
    const path = join(out, name);
    writeFileSync(path, `${JSON.stringify(built, null, 1)}\n`);
    return path;
  });
}

function blocker(trace: JsonObject): string | null {
  if (trace.format !== FORMAT) return `format ${JSON.stringify(trace.format)}, this build reads ${FORMAT}`;
  if (trace.replayable === false) return String(trace.why_not || "the mined run kept no reads or calls");
  const broken = malformed(trace);
  return broken ? `the trace body is malformed: ${broken}` : null;
}

export function report(folder: string): string[] {
  const loaded = traceFiles(folder).map(load);
  const runs = loaded.map((trace) => {
    const shown: JsonObject = trace ?? { format: null, outcome: "?" };
    return { trace: shown, why: trace ? blocker(trace) : "the file is not a JSON trace" };
  });
  const replayable = runs.filter((r) => r.why === null).length;
  const positive = runs.filter((r) => polarityOf(r.trace) === "positive").length;
  const perFr = new Map<string, { replayable: number; not: number }>();
  for (const { trace, why } of runs) {
    for (const fr of isObject(trace.frs) ? Object.keys(trace.frs) : ["no FR"]) {
      const counts = perFr.get(fr) ?? { replayable: 0, not: 0 };
      counts[why === null ? "replayable" : "not"] += 1;
      perFr.set(fr, counts);
    }
  }
  const reasons = new Map<string, number>();
  for (const { why } of runs) {
    if (why === null) continue;
    const grouped = why.replace(/<([a-z]+)-\d+>/g, "<$1>");
    reasons.set(grouped, (reasons.get(grouped) ?? 0) + 1);
  }
  return [
    `runs: ${runs.length} | replayable=${replayable} not-replayable=${runs.length - replayable} | positive=${positive} negative=${runs.length - positive}`,
    ...[...perFr.keys()].sort(frOrder).map((fr) => `${fr}: replayable=${perFr.get(fr)?.replayable} not=${perFr.get(fr)?.not}`),
    ...(reasons.size ? ["not replayable, by reason:", ...[...reasons].sort((a, b) => b[1] - a[1]).map(([why, n]) => `  ${n}x ${why}`)] : [])
  ];
}
