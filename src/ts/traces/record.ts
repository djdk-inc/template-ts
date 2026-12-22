import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { format } from "node:util";
import { literal } from "./patterns";
import {
  digest,
  expandHome,
  flatten,
  type Json,
  type JsonObject,
  keyId,
  PLACEHOLDER_SOURCE,
  placeholdersIn,
  REPLAY_BASE,
  Redactor,
  TOO_DEEP,
  traceKey
} from "./redact";

export const FORMAT = "traces/1";
const HEADING = /^(#{1,6})\s+(.*)$/;
const FR_TITLE = /^FR-0*(\d+)\b/;
const FR_VERSION = /^\s*(?:[-*]\s+)?(?:\*\*)?Version(?:\*\*)?\s*:\s*(?:\*\*)?\s*v?(\d+)\b/i;
const FENCE = /^```[\s\S]*?^```/gm;
const FR_ID = /^FR-?0*(\d+)$/i;
const PROGRAMMING_ERRORS = [TypeError, ReferenceError, RangeError, SyntaxError, EvalError, URIError];
const BUILTIN_ERRORS = [Error, ...PROGRAMMING_ERRORS] as const;
const HIDDEN_ERROR_KEYS = new Set(["message", "stack", "line", "column", "sourceURL", "originalLine", "originalColumn"]);

export type Status = "ok" | "fail" | "crash";
export type ErrorClass = { new (...args: never[]): Error; readonly name: string; readonly prototype: Error };
export type Command<I = never> = (rec: Recorder, inputs: I) => unknown;
export type Entry = JsonObject;
export type Tape = { reads: Entry[]; calls: Entry[]; clock: Entry[] };
export type Kind = keyof Tape;

export class Diverged extends Error {
  constructor(
    message: string,
    readonly beyond = false
  ) {
    super(message);
  }
}

export class Exit extends Error {
  constructor(readonly code = 0) {
    super(`Exit: ${code}`);
  }
}

class ReplayedError extends Error {
  constructor(
    readonly kind: string,
    message: string,
    readonly status: Status
  ) {
    super(message);
  }
}

const registered = new Set<ErrorClass>();

export function registerError(...classes: ErrorClass[]): void {
  for (const found of classes) registered.add(found);
}

function errorParts(error: unknown): [kind: string, message: string, status: Status] {
  if (error instanceof ReplayedError) return [error.kind, error.message, error.status];
  if (!(error instanceof Error)) return [typeof error, String(error), "crash"];
  const status = PROGRAMMING_ERRORS.some((c) => error instanceof c) ? "crash" : "fail";
  return [error.constructor.name, error.message, status];
}

export function plain(value: unknown): Json {
  try {
    const text = JSON.stringify(value, (_, found) => {
      if (typeof found === "bigint") return String(found);
      if (found instanceof Set) return [...found];
      if (found instanceof Map) return Object.fromEntries(found);
      return found;
    });
    return text === undefined ? null : (JSON.parse(text) as Json);
  } catch (error) {
    if (error instanceof RangeError) return TOO_DEEP;
    throw error;
  }
}

function errorEntry(error: unknown, redactor: Redactor): JsonObject {
  const [kind, message, status] = errorParts(error);
  const entry: JsonObject = {
    error: redactor.text(message),
    error_type: kind,
    error_class: kind,
    error_status: status
  };
  if (error instanceof Error && !(error instanceof ReplayedError)) {
    const attrs = Object.entries(error).filter(([k]) => !k.startsWith("_") && !HIDDEN_ERROR_KEYS.has(k));
    if (attrs.length > 0) entry.error_attrs = redactor.value(plain(Object.fromEntries(attrs)));
  }
  return entry;
}

function rebuild(entry: JsonObject, known: ErrorClass[]): Error {
  const message = String(entry.error);
  const kind = String(entry.error_type);
  const status = String(entry.error_status) as Status;
  const name = String(entry.error_class ?? kind);
  const builtin = BUILTIN_ERRORS.find((c) => c.name === name);
  const custom = [...known, ...registered].find((c) => c.name === name);
  let error: Error | undefined;
  if (builtin) error = new builtin(message);
  else if (custom) {
    error = Object.create(custom.prototype) as Error;
    Object.defineProperty(error, "message", { value: message, writable: true, configurable: true });
    Object.defineProperty(error, "stack", { value: `${name}: ${message}`, writable: true, configurable: true });
  }
  if (!error) return new ReplayedError(kind, message, status);
  const attrs = entry.error_attrs;
  if (attrs !== null && typeof attrs === "object" && !Array.isArray(attrs)) {
    for (const [key, value] of Object.entries(attrs)) Reflect.set(error, key, value);
  }
  const [rebuiltKind, rebuiltMessage, rebuiltStatus] = errorParts(error);
  return rebuiltKind === kind && rebuiltMessage === message && rebuiltStatus === status ? error : new ReplayedError(kind, message, status);
}

export function frId(text: string): string {
  const found = FR_ID.exec(text.trim());
  if (!found) throw new Error(`not an FR id: ${JSON.stringify(text)}`);
  return `FR-${Number(found[1])}`;
}

export function frVersions(product: string): Record<string, number> {
  if (!isFile(product)) return {};
  const versions: Record<string, number> = {};
  let current: [string, number] | null = null;
  for (const line of readFileSync(product, "utf8").replace(FENCE, "").split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) {
      const level = (heading[1] as string).length;
      if (current && level <= current[1]) current = null;
      const title = FR_TITLE.exec((heading[2] as string).trim());
      if (title && !current) {
        current = [`FR-${Number(title[1])}`, level];
        versions[current[0]] ??= 1;
      }
      continue;
    }
    const found = FR_VERSION.exec(line);
    if (current && found) versions[current[0]] = Number(found[1]);
  }
  return versions;
}

function isFile(file: string): boolean {
  return existsSync(file) && statSync(file).isFile();
}

export function projectRoot(start = process.cwd()): string {
  const here = resolve(start);
  for (let folder = here; ; folder = dirname(folder)) {
    if (isFile(join(folder, "package.json"))) return folder;
    if (folder === dirname(folder)) return here;
  }
}

export type Settings = { dir?: string; product?: string; commands?: Record<string, string> };

export function settings(root: string): Settings {
  const file = join(root, "package.json");
  if (!isFile(file)) return {};
  return (JSON.parse(readFileSync(file, "utf8")) as { traces?: Settings }).traces ?? {};
}

function under(root: string, file: string): string {
  return isAbsolute(file) ? file : join(root, file);
}

export function tracesDir(root: string): string {
  return under(root, expandHome(process.env.TRACES_DIR || settings(root).dir || "work/traces"));
}

export function productPath(root: string): string {
  return under(root, settings(root).product ?? "PRODUCT.md");
}

export function git(root: string, ...args: string[]): { code: number; out: string } {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  const done = Bun.spawnSync(["git", "-C", root, ...args], { env, stdout: "pipe", stderr: "pipe" });
  return { code: done.exitCode, out: done.stdout.toString().trim() };
}

export function sourceCommit(root: string): string | null {
  const done = git(root, "rev-parse", "HEAD");
  return done.code === 0 ? done.out || null : null;
}

export class Matcher {
  private binding = new Map<string, string>();
  base = REPLAY_BASE;
  served = new Set<string>();
  digests: Record<string, string> = {};
  key: Buffer | null = null;
  origin: Redactor["origin"] = new Map();

  private keyed(): boolean {
    return this.key !== null && Object.keys(this.digests).length > 0;
  }

  private holds(recorded: string, value: string): boolean {
    const kind = recorded.slice(1, recorded.lastIndexOf("-"));
    const want = this.digests[recorded];
    return this.key !== null && want !== undefined && want === digest(this.key, kind, value);
  }

  same(built: Json, recorded: Json): boolean {
    const trial = new Map(this.binding);
    if (!this.walk(built, recorded, trial)) return false;
    this.binding = trial;
    return true;
  }

  private walk(built: Json, recorded: Json, trial: Map<string, string>): boolean {
    if (typeof built === "string" && typeof recorded === "string") return this.text(built, recorded, trial);
    if (built === null || recorded === null || typeof built !== "object" || typeof recorded !== "object") {
      return built === recorded;
    }
    if (Array.isArray(built) || Array.isArray(recorded)) {
      return (
        Array.isArray(built) &&
        Array.isArray(recorded) &&
        built.length === recorded.length &&
        built.every((item, i) => this.walk(item, recorded[i] as Json, trial))
      );
    }
    const keys = Object.keys(built);
    return (
      keys.length === Object.keys(recorded).length && keys.every((k) => Object.hasOwn(recorded, k) && this.walk(built[k] as Json, recorded[k] as Json, trial))
    );
  }

  private text(built: string, recorded: string, trial: Map<string, string>): boolean {
    if (built === recorded) return true;
    const split = new RegExp(`(${PLACEHOLDER_SOURCE})`, "u");
    const ours = built.split(split);
    const theirs = recorded.split(split);
    if (ours.length === theirs.length && ours.every((part, i) => i % 2 === 1 || part === theirs[i])) {
      const attempt = new Map(trial);
      if (ours.every((part, i) => i % 2 === 0 || this.pair(part, theirs[i] as string, attempt))) {
        for (const [a, b] of attempt) trial.set(a, b);
        return true;
      }
    }
    if (!this.keyed() || theirs.length === 1) return false;
    const pattern = theirs.map((part, i) => (i % 2 === 0 ? literal(part) : "([\\s\\S]+?)")).join("");
    const found = new RegExp(`^${pattern}$`, "u").exec(built);
    if (!found) return false;
    const attempt = new Map(trial);
    const whole = new RegExp(`^${PLACEHOLDER_SOURCE}$`, "u");
    for (const [index, got] of found.slice(1).entries()) {
      const expected = theirs[index * 2 + 1] as string;
      if (whole.test(got as string)) {
        if (!this.pair(got as string, expected, attempt)) return false;
      } else if (placeholdersIn(got as string).length > 0 || !this.holds(expected, got as string)) return false;
    }
    for (const [a, b] of attempt) trial.set(a, b);
    return true;
  }

  private pair(a: string, b: string, trial: Map<string, string>): boolean {
    const dash = a.lastIndexOf("-");
    const kind = a.slice(1, dash);
    if (Number(a.slice(dash + 1, -1)) <= this.base) return a === b;
    const bound = trial.get(a);
    if (!b.startsWith(`<${kind}-`) || (bound !== undefined && bound !== b)) return false;
    if (bound === undefined && [...trial.values()].includes(b)) return false;
    const origin = this.origin.get(a);
    if (this.keyed() && b in this.digests && origin) {
      if (!this.holds(b, origin[1])) return false;
    } else if (this.served.has(b)) return false;
    trial.set(a, b);
    return true;
  }
}

export class Recorder {
  readonly redactor: Redactor;
  readonly tape: Tape | null;
  readonly matcher = new Matcher();
  readonly reads: Entry[] = [];
  readonly calls: Entry[] = [];
  readonly clock: Entry[] = [];
  errorClasses: ErrorClass[] = [];
  diverged: Diverged | null = null;
  exited: Exit | null = null;
  sideEffects = 0;
  private step = 0;

  constructor(options: { redactor?: Redactor; tape?: Tape } = {}) {
    this.redactor = options.redactor ?? new Redactor();
    this.tape = options.tape ?? null;
  }

  private diverge(message: string, beyond = false): never {
    this.diverged ??= new Diverged(message, beyond);
    throw this.diverged;
  }

  private inOrder(label: string, index: number, entry: Entry): void {
    if (Number.isInteger(entry.step) && entry.step !== this.step) {
      this.diverge(`order: the build made ${label} ${index + 1} as step ${this.step + 1}, the trace as step ${Number(entry.step) + 1}`);
    }
    this.step += 1;
  }

  private nextOnTape(kind: "reads" | "calls", index: number, want: JsonObject): Entry {
    if (this.diverged) throw this.diverged;
    const label = kind.slice(0, -1);
    const entry = this.tape?.[kind][index];
    if (!entry) {
      this.diverge(`${label} ${index + 1}: the build asked for ${JSON.stringify(want)}, the trace has no more ${kind}`, true);
    }
    const got = Object.fromEntries(Object.keys(want).map((k) => [k, entry[k] ?? null]));
    if (!this.matcher.same(want, got)) {
      this.diverge(`${label} ${index + 1}: the build asked for ${JSON.stringify(want)}, the trace has ${JSON.stringify(got)}`);
    }
    this.inOrder(label, index, entry);
    return entry;
  }

  private async take<T>(into: Entry[], want: JsonObject, run: () => T | Promise<T>, field: string, key: string): Promise<T> {
    const entry: Entry = { step: this.step++, ...want };
    into.push(entry);
    try {
      const value = await run();
      entry[field] = this.redactor.value(plain(value), key);
      return value;
    } catch (error) {
      Object.assign(entry, errorEntry(error, this.redactor));
      throw error;
    }
  }

  private replayed<T>(into: Entry[], entry: Entry, field: string): T {
    into.push(entry);
    if ("error" in entry) throw rebuild(entry, this.errorClasses);
    return structuredClone(entry[field] ?? null) as T;
  }

  async read<T>(source: string, key: string, fetch: () => T | Promise<T>): Promise<T> {
    const want: JsonObject = { source, key: this.redactor.text(key) };
    if (this.tape) return this.replayed<T>(this.reads, this.nextOnTape("reads", this.reads.length, want), "value");
    return this.take(this.reads, want, fetch, "value", key);
  }

  async call<T>(tool: string, args: Record<string, unknown>, act: () => T | Promise<T>): Promise<T> {
    const want: JsonObject = { tool, args: this.redactor.value(plain(args)) };
    if (this.tape) return this.replayed<T>(this.calls, this.nextOnTape("calls", this.calls.length, want), "result");
    this.sideEffects += 1;
    return this.take(this.calls, want, act, "result", "");
  }

  now(): Date {
    if (this.tape) {
      if (this.diverged) throw this.diverged;
      const index = this.clock.length;
      const entry = this.tape.clock[index];
      if (!entry) this.diverge(`clock ${index + 1}: the build read the clock more often than the trace`, true);
      this.inOrder("clock", index, entry);
      this.clock.push(entry);
      return new Date(String(entry.at));
    }
    const moment = new Date();
    this.clock.push({ step: this.step++, at: moment.toISOString() });
    return moment;
  }
}

export type Outcome = {
  status: Status;
  result: Json;
  stdout: string;
  error: string | null;
  value: unknown;
  exit: Exit | null;
};

type Capture = { recorder: Recorder; out: string[]; echo: boolean };

const captured = new AsyncLocalStorage<Capture>();
let patched = false;
let importing: Capture | null = null;

function patchProcess(): void {
  if (patched) return;
  patched = true;
  for (const method of ["log", "info"] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]): void => {
      const capture = captured.getStore();
      capture?.out.push(`${format(...args)}\n`);
      if (!capture || capture.echo) original(...args);
    };
  }
  const write = process.stdout.write.bind(process.stdout) as (...args: unknown[]) => boolean;
  process.stdout.write = ((...args: unknown[]): boolean => {
    const capture = captured.getStore();
    const chunk = args[0];
    capture?.out.push(typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8"));
    if (!capture || capture.echo) return write(...args);
    const done = args.at(-1);
    if (typeof done === "function") done();
    return true;
  }) as typeof process.stdout.write;
  const exit = process.exit.bind(process);
  process.exit = ((code?: number): never => {
    const capture = captured.getStore() ?? importing;
    if (!capture) return exit(code);
    capture.recorder.exited ??= new Exit(Number(code ?? process.exitCode ?? 0));
    throw capture.recorder.exited;
  }) as typeof process.exit;
}

export async function captureExit<T>(recorder: Recorder, load: () => Promise<T>): Promise<T> {
  patchProcess();
  importing = { recorder, out: [], echo: false };
  try {
    return await load();
  } finally {
    importing = null;
  }
}

export async function execute<I>(command: Command<I>, recorder: Recorder, inputs: I, echo = false): Promise<Outcome> {
  patchProcess();
  const capture: Capture = { recorder, out: [], echo };
  const clean = recorder.redactor;
  let value: unknown;
  let thrown: { error: unknown } | null = null;
  try {
    value = await captured.run(capture, async () => command(recorder, inputs));
  } catch (error) {
    thrown = { error };
  }
  if (recorder.diverged) throw recorder.diverged;
  const exit = recorder.exited ?? (thrown?.error instanceof Exit ? thrown.error : null);
  const stdout = (): string => clean.text(capture.out.join(""));
  if (exit) {
    const error = exit.code ? clean.text(`Exit: ${exit.code}`) : null;
    return { status: exit.code ? "fail" : "ok", result: null, stdout: stdout(), error, value: undefined, exit };
  }
  if (thrown) {
    const [kind, message, status] = errorParts(thrown.error);
    return { status, result: null, stdout: stdout(), error: clean.text(`${kind}: ${message}`), value: undefined, exit: null };
  }
  return { status: "ok", result: clean.value(plain(value)), stdout: stdout(), error: null, value, exit: null };
}

export type RunOptions<I> = { inputs?: I; frs?: string[]; root?: string };

export async function run<I = Record<string, never>>(
  name: string,
  command: Command<I>,
  options: RunOptions<I> = {}
): Promise<{ outcome: Outcome; path: string }> {
  const base = projectRoot(options.root);
  const redactor = new Redactor();
  const recorder = new Recorder({ redactor });
  const product = productPath(base);
  const current = frVersions(product);
  const frs = (options.frs ?? []).map(frId);
  const unknown = isFile(product) ? frs.filter((fr) => !(fr in current)) : [];
  if (unknown.length > 0) throw new Error(`${unknown.join(", ")} not in ${product}; a trace names only FRs that exist`);
  const inputs = (options.inputs ?? {}) as I;
  const cleanInputs = redactor.value(plain(inputs));
  const started = new Date();
  const outcome = await execute(command, recorder, plain(inputs) as I, true);
  const stamp = started.toISOString().replace(/[-:]/g, "").slice(0, 15);
  const runId = `${stamp}-${name}-${randomBytes(3).toString("hex")}`;
  const commit = sourceCommit(base);
  const build = git(base, "rev-parse", "--short=12", "HEAD");
  const document: JsonObject = {
    format: FORMAT,
    run: runId,
    command: name,
    started: started.toISOString(),
    build: build.code === 0 ? build.out : "unknown",
    frs: Object.fromEntries(frs.map((fr) => [fr, current[fr] ?? 1])),
    inputs: cleanInputs,
    reads: recorder.reads,
    calls: recorder.calls,
    clock: recorder.clock,
    outcome: outcome.status,
    result: outcome.result,
    stdout: outcome.stdout,
    error: outcome.error
  };
  if (commit) document.commit = commit;
  for (const field of ["inputs", "reads", "calls", "result", "stdout", "error"]) {
    document[field] = redactor.value(document[field] as Json);
  }
  document.redacted = { ...redactor.counts };
  const key = traceKey(true);
  if (key) {
    document.key_id = keyId(key);
    document.digests = redactor.digests(key, placeholdersIn(flatten(document)));
  }
  outcome.result = document.result as Json;
  outcome.stdout = String(document.stdout);
  outcome.error = document.error as string | null;
  const folder = tracesDir(base);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `${runId}.json`);
  writeFileSync(path, `${JSON.stringify(document, null, 1)}\n`);
  if (recorder.exited) process.exit(recorder.exited.code);
  if (outcome.exit) throw outcome.exit;
  return { outcome, path };
}
