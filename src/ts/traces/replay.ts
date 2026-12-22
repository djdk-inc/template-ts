import { randomInt } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import {
  type Command,
  captureExit,
  Diverged,
  type ErrorClass,
  execute,
  FORMAT,
  git,
  type Kind,
  type Outcome,
  projectRoot,
  Recorder,
  sourceCommit,
  type Tape
} from "./record";
import { flatten, type Json, type JsonObject, keyId, MAX_DEPTH, placeholdersIn, REPLAY_BASE, Redactor, traceKey } from "./redact";

export const STATUSES = ["PASS", "FAIL", "RE-RECORD", "CHANGED", "NOT-REPLAYABLE"] as const;
export type ReplayStatus = (typeof STATUSES)[number];
const KINDS: Kind[] = ["reads", "calls", "clock"];
const FR_KEY = /^FR-\d+$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const ENTRY_KEYS: Record<Kind, [required: string[], either: string[]]> = {
  reads: [
    ["source", "key"],
    ["value", "error"]
  ],
  calls: [
    ["tool", "args"],
    ["result", "error"]
  ],
  clock: [["at"], ["at"]]
};

export type Result = {
  name: string;
  status: ReplayStatus;
  command: string;
  polarity: string;
  frs: string[];
  reason: string;
  side_effects: number;
};

export function frOrder(a: string, b: string): number {
  const number = (fr: string): number => (/^\d+$/.test(fr.replace(/^FR-/, "")) ? Number(fr.replace(/^FR-/, "")) : 1e9);
  return number(a) - number(b) || (a < b ? -1 : a > b ? 1 : 0);
}

function tally(values: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export class Summary {
  constructor(
    readonly results: Result[],
    readonly corpus: number = results.length
  ) {}

  counts(): Record<ReplayStatus, number> {
    return Object.fromEntries(STATUSES.map((s) => [s, this.results.filter((r) => r.status === s).length])) as Record<ReplayStatus, number>;
  }

  byFr(): Record<string, Record<string, number>> {
    const names = [...new Set(this.results.flatMap((r) => (r.frs.length ? r.frs : ["no FR"])))].sort(frOrder);
    return Object.fromEntries(
      names.map((fr) => {
        const mine = this.results.filter((r) => (r.frs.length ? r.frs.includes(fr) : fr === "no FR"));
        return [fr, Object.fromEntries(tally(mine.map((r) => r.status)))];
      })
    );
  }

  sampled(): boolean {
    return this.corpus > this.results.length;
  }

  exitCode(): number {
    return this.results.some((r) => r.status === "FAIL") ? 1 : 0;
  }

  lines(): string[] {
    const counts = this.counts();
    const total = this.results.length;
    const sampled = this.sampled() ? ` (sampled ${total} of ${this.corpus}; --all replays every trace)` : "";
    const unreplayable = tally(this.results.filter((r) => r.status === "NOT-REPLAYABLE").map((r) => r.reason));
    return [
      ...this.results.map((r) => `${r.status} ${r.name} ${r.command} ${r.polarity} [${r.frs.join(",") || "no FR"}]${r.reason ? `: ${r.reason}` : ""}`),
      `traces: ${total}${sampled} | ${STATUSES.map((s) => `${s}=${counts[s]}`).join(" ")}`,
      ...Object.entries(this.byFr()).map(
        ([fr, c]) =>
          `${fr}: ${Object.entries(c)
            .sort()
            .map(([s, n]) => `${s}=${n}`)
            .join(" ")}`
      ),
      ...(unreplayable.length ? ["not replayable, by reason:", ...unreplayable.map(([why, n]) => `  ${n}x ${why}`)] : [])
    ];
  }

  asJson() {
    return { counts: this.counts(), by_fr: this.byFr(), results: this.results, corpus: this.corpus, sampled: this.sampled() };
  }
}

export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function load(path: string): JsonObject | null {
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

export function traceFiles(folder: string): string[] {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return [];
  return [...new Bun.Glob("**/*.json").scanSync({ cwd: folder, dot: true })].map((f) => join(folder, f)).sort();
}

export async function resolveSpec(spec: string, root: string): Promise<{ found: unknown; exports: Record<string, unknown> }> {
  const [module = "", name = ""] = spec.split(":");
  const exports = (await import(Bun.resolveSync(module.startsWith("/") ? module : `./${module}`, root))) as Record<string, unknown>;
  const found = exports[name];
  if (typeof found !== "function") throw new Error(`no function ${name} in ${module}`);
  return { found, exports };
}

export function polarityOf(trace: JsonObject): string {
  const mined = trace.mined;
  if (isObject(mined) && (mined.polarity === "positive" || mined.polarity === "negative")) return mined.polarity;
  return trace.outcome === "ok" ? "positive" : "negative";
}

function stale(frs: JsonObject, current: Record<string, number>): string | null {
  const changed = Object.keys(frs)
    .sort(frOrder)
    .flatMap((fr) => {
      if (!(fr in current)) return [`${fr} is no longer in PRODUCT.md`];
      return current[fr] !== frs[fr] ? [`${fr} changed on purpose: version ${frs[fr]} to ${current[fr]}`] : [];
    });
  return changed.join("; ") || null;
}

function tooDeep(document: Json, limit = MAX_DEPTH + 10): boolean {
  const stack: [Json, number][] = [[document, 0]];
  for (let next = stack.pop(); next; next = stack.pop()) {
    const [item, depth] = next;
    if (depth > limit) return true;
    if (item !== null && typeof item === "object") {
      for (const value of Object.values(item)) stack.push([value, depth + 1]);
    }
  }
  return false;
}

function badEntry(kind: Kind, entry: JsonObject, index: number): string | null {
  const label = `${kind === "clock" ? kind : kind.slice(0, -1)} ${index}`;
  const [required, either] = ENTRY_KEYS[kind];
  const missing = required.filter((k) => !(k in entry));
  if (missing.length) return `${label} lacks ${missing.join(", ")}`;
  if (!either.some((k) => k in entry)) return `${label} has neither ${either.join(" nor ")}`;
  if (kind !== "clock" && either.every((k) => k in entry)) return `${label} has both ${either.join(" and ")}`;
  if ("error" in entry && typeof entry.error !== "string") return `${label} error is not text`;
  const texts = [...required, "error_type", "error_class", "error_status"].filter((k) => k in entry && k !== "args");
  if (kind !== "clock" && texts.some((k) => typeof entry[k] !== "string")) return `${label} has a field that is not text`;
  if ("step" in entry && !Number.isInteger(entry.step)) return `${label} step is not a whole number`;
  if ("error_attrs" in entry && !isObject(entry.error_attrs)) return `${label} error_attrs is not an object`;
  if (kind === "calls" && !isObject(entry.args)) return `${label} args is not an object`;
  if (kind === "clock" && !(ISO_TIME.test(String(entry.at)) && !Number.isNaN(Date.parse(String(entry.at))))) {
    return `${label} has no time`;
  }
  return null;
}

export function malformed(trace: JsonObject): string | null {
  if (tooDeep(trace)) return `it is nested deeper than ${MAX_DEPTH + 10} levels`;
  if (!isObject(trace.inputs ?? {})) return "inputs is not an object";
  for (const key of ["inputs", "reads", "calls", "clock", "outcome", "result", "stdout"]) {
    if (!(key in trace)) return `${key} is missing`;
  }
  const frs = trace.frs ?? {};
  if (!isObject(frs) || !Object.entries(frs).every(([k, v]) => FR_KEY.test(k) && Number.isInteger(v))) {
    return "frs is not an object of FR versions";
  }
  for (const kind of KINDS) {
    const entries = trace[kind];
    if (!Array.isArray(entries) || !entries.every(isObject)) return `${kind} is not a list of objects`;
    for (const [index, entry] of (entries as JsonObject[]).entries()) {
      const broken = badEntry(kind, entry, index + 1);
      if (broken) return broken;
    }
  }
  if (!["ok", "fail", "crash"].includes(trace.outcome as string)) return "outcome is not ok, fail or crash";
  if (trace.outcome !== "ok" && typeof trace.error !== "string") return "a failed run has no error text";
  if (trace.error !== undefined && trace.error !== null && typeof trace.error !== "string") return "error is not text";
  if (typeof trace.stdout !== "string") return "stdout is not text";
  for (const key of ["started", "run", "build", "commit"]) {
    if (key in trace && typeof trace[key] !== "string") return `${key} is not text`;
  }
  if ("redacted" in trace && !isObject(trace.redacted)) return "redacted is not an object";
  const digests = trace.digests ?? {};
  if (!isObject(digests) || !Object.values(digests).every((v) => typeof v === "string")) return "digests is not an object of text";
  if ("key_id" in trace && typeof trace.key_id !== "string") return "key_id is not text";
  return null;
}

function short(value: Json): string {
  const text = JSON.stringify(value);
  return text.length <= 160 ? text : `${text.slice(0, 159)}…`;
}

function entries(trace: JsonObject, kind: Kind): JsonObject[] {
  const found = trace[kind];
  return Array.isArray(found) ? (found as JsonObject[]) : [];
}

function firstDifference(trace: JsonObject, got: Outcome, recorder: Recorder): string | null {
  for (const kind of KINDS) {
    const used = recorder[kind].length;
    const total = entries(trace, kind).length;
    if (used !== total) return `${kind}: the build used ${used} of the trace's ${total}`;
  }
  const pairs: [string, Json, Json][] = [
    ["outcome", trace.outcome ?? null, got.status],
    ["error", trace.error ?? null, got.error],
    ["result", trace.result ?? null, got.result],
    ["stdout", trace.stdout ?? null, got.stdout]
  ];
  const found = pairs.find(([, want, have]) => !recorder.matcher.same(have, want));
  return found ? `${found[0]}: the trace has ${short(found[1])}, the build gave ${short(found[2])}` : null;
}

function movedOn(trace: JsonObject, got: Outcome | null, beyond: boolean, recorder: Recorder): boolean {
  const reachedEnd = KINDS.every((kind) => recorder[kind].length >= entries(trace, kind).length);
  if (!got) return beyond && reachedEnd;
  if (got.status === "crash" && trace.outcome !== "crash") return false;
  if (got.status !== "ok" && !reachedEnd) return false;
  return got.status === "ok" || got.error !== trace.error;
}

function replayBase(trace: JsonObject): number {
  const numbers = placeholdersIn(flatten(trace)).map((p) => Number(p.slice(p.lastIndexOf("-") + 1, -1)));
  const highest = numbers.reduce((a, b) => Math.max(a, b), 0);
  let base = REPLAY_BASE;
  while (numbers.length && highest >= base) base *= 10;
  return base;
}

function served(trace: JsonObject): Set<string> {
  const given: Json[] = [trace.inputs ?? null];
  for (const entry of entries(trace, "reads")) given.push(entry.value ?? null, entry.error ?? null);
  for (const entry of entries(trace, "calls")) given.push(entry.result ?? null, entry.error ?? null);
  return new Set(placeholdersIn(flatten(given)));
}

type Context = { current: Record<string, number>; commands: Record<string, string>; root: string; contains: (c: string) => boolean };

async function replayOne(path: string, context: Context): Promise<Result> {
  const trace = load(path);
  const name = basename(path, ".json");
  const result: Result = { name, status: "NOT-REPLAYABLE", command: "?", polarity: "?", frs: [], reason: "", side_effects: 0 };
  if (!trace) return { ...result, reason: "the file is not a JSON trace" };
  const frs = isObject(trace.frs) ? trace.frs : {};
  result.command = String(trace.command ?? "?");
  result.polarity = polarityOf(trace);
  result.frs = Object.keys(frs).sort(frOrder);
  const listed = (reason: string): Result => ({ ...result, reason });
  if (trace.format !== FORMAT) return listed(`format ${JSON.stringify(trace.format)}, this build reads ${FORMAT}`);
  if (trace.replayable === false) return listed(String(trace.why_not || "the mined run kept no reads or calls"));
  const broken = malformed(trace);
  if (broken) return listed(`the trace body is malformed: ${broken}`);
  const commit = trace.commit;
  if (typeof commit === "string" && commit && !context.contains(commit)) {
    return listed(`recorded at ${commit.slice(0, 10)}, which this build does not contain (an unmerged branch)`);
  }
  const why = Object.keys(context.current).length ? stale(frs, context.current) : null;
  if (why) return { ...result, status: "RE-RECORD", reason: why };
  const spec = Object.hasOwn(context.commands, result.command) ? context.commands[result.command] : undefined;
  if (spec === undefined) {
    return listed(`the build has no traced command ${JSON.stringify(result.command)} (package.json traces.commands)`);
  }
  const base = replayBase(trace);
  const redactor = new Redactor({ base });
  const tape = Object.fromEntries(KINDS.map((kind) => [kind, entries(trace, kind)])) as Tape;
  const recorder = new Recorder({ redactor, tape });
  let command: Command<unknown>;
  try {
    const loaded = await captureExit(recorder, () => resolveSpec(spec, context.root));
    if (recorder.exited) throw recorder.exited;
    command = loaded.found as Command<unknown>;
    recorder.errorClasses = Object.values(loaded.exports).filter((v): v is ErrorClass => typeof v === "function" && v.prototype instanceof Error);
  } catch (error) {
    return { ...result, status: "FAIL", reason: `${spec} does not import: ${String(error)}` };
  }
  recorder.matcher.served = served(trace);
  recorder.matcher.base = base;
  const key = traceKey(false);
  if (key && trace.key_id === keyId(key)) {
    recorder.matcher.key = key;
    recorder.matcher.digests = (trace.digests ?? {}) as Record<string, string>;
    recorder.matcher.origin = redactor.origin;
  }
  let got: Outcome | null = null;
  let difference: string | null;
  let beyond = false;
  try {
    got = await execute(command, recorder, structuredClone(trace.inputs ?? {}));
    difference = firstDifference(trace, got, recorder);
  } catch (error) {
    if (!(error instanceof Diverged)) throw error;
    got = null;
    difference = error.message;
    beyond = error.beyond;
  }
  result.side_effects = recorder.sideEffects;
  if (difference === null) return { ...result, status: "PASS" };
  const reason = redactor.text(difference);
  if (result.polarity === "positive" || !movedOn(trace, got, beyond, recorder)) return { ...result, status: "FAIL", reason };
  return { ...result, status: "CHANGED", reason: `the build no longer repeats this recorded ${String(trace.outcome)}: ${reason}` };
}

function pick<T>(items: T[], count: number): T[] {
  const pool = [...items];
  return Array.from({ length: count }, () => pool.splice(randomInt(pool.length), 1)[0] as T);
}

export type ReplayOptions = {
  current: Record<string, number>;
  commands: Record<string, string>;
  sample?: number | null;
  root?: string;
};

export async function replay(folder: string, options: ReplayOptions): Promise<Summary> {
  let paths = traceFiles(folder);
  const corpus = paths.length;
  if (options.sample != null && corpus > options.sample) paths = pick(paths, options.sample).sort();
  const root = options.root ?? projectRoot();
  const head = sourceCommit(root);
  const known = new Map<string, boolean>();
  const contains = (commit: string): boolean => {
    if (head === null) return true;
    let found = known.get(commit);
    if (found === undefined) {
      found = git(root, "merge-base", "--is-ancestor", commit, head).code === 0;
      known.set(commit, found);
    }
    return found;
  };
  const results: Result[] = [];
  for (const path of paths) {
    results.push(await replayOne(path, { current: options.current, commands: options.commands, root, contains }));
  }
  return new Summary(results, corpus);
}
