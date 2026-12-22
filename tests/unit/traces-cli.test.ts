import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

setDefaultTimeout(30_000);

const ROOT = resolve(import.meta.dir, "../..");
const LIB = join(ROOT, "src/ts/traces/index.ts");
const CLI = join(ROOT, "src/ts/traces/cli.ts");
const at = (user: string, domain = "example.org"): string => [user, domain].join("@");

type Trace = Record<string, any>;
type Result = { name: string; command: string; status: string; reason: string; frs: string[] };
type Replay = { results: Result[]; counts: Record<string, number>; corpus: number; sampled: boolean };

const RECORD = `
import { run } from ${JSON.stringify(LIB)};
const [module, name, inputs, frs] = process.argv.slice(2);
const loaded = await import("./" + module);
const { outcome, path } = await run(name, loaded[name], { inputs: JSON.parse(inputs), frs: JSON.parse(frs) });
console.log("VALUE " + outcome.value);
console.log(path);
`;

function env(extra: Record<string, string> = {}): Record<string, string> {
  const inherited = Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") && !k.startsWith("TRACES_"));
  return {
    ...(Object.fromEntries(inherited) as Record<string, string>),
    TRACES_KEY: "e2e-only-trace-key",
    TRACES_NAMES_FILE: "no-names.txt",
    ...extra
  };
}

function spawn(cwd: string, args: string[], extra: Record<string, string> = {}) {
  const done = Bun.spawnSync([process.execPath, ...args], { cwd, env: env(extra), stdout: "pipe", stderr: "pipe" });
  return { code: done.exitCode, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
}

function project(modules: Record<string, string>, commands: Record<string, string>, product?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "traces-"));
  const manifest = { name: "shop", type: "module", traces: { dir: "traces", commands } };
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
  writeFileSync(join(dir, "record.ts"), RECORD);
  for (const [file, source] of Object.entries(modules)) writeFileSync(join(dir, file), source);
  if (product) writeFileSync(join(dir, "PRODUCT.md"), product);
  return dir;
}

function commandsOf(module: string, names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, `${module}:${name}`]));
}

function record(dir: string, module: string, name: string, inputs: object = {}, frs: string[] = [], extra: Record<string, string> = {}) {
  const done = spawn(dir, ["record.ts", `${module}.ts`, name, JSON.stringify(inputs), JSON.stringify(frs)], extra);
  return { ...done, path: done.stdout.trim().split("\n").at(-1) as string };
}

const json = <T = Trace>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const files = (folder: string): string[] =>
  readdirSync(folder)
    .sort()
    .map((f) => join(folder, f));
const corpusText = (folder: string): string =>
  files(folder)
    .map((f) => readFileSync(f, "utf8"))
    .join("");
const traceOf = (dir: string, command: string): string => files(join(dir, "traces")).find((f) => json(f).command === command) as string;

function replayed(dir: string, extra: Record<string, string> = {}, ...args: string[]) {
  const done = spawn(dir, [CLI, "replay", ...args, "--all", "--json"], extra);
  if (!done.stdout) throw new Error(done.stderr);
  const parsed = JSON.parse(done.stdout) as Replay;
  return { ...parsed, code: done.code };
}

const statuses = (r: Replay): string[] => r.results.map((x) => x.status);
const byCommand = (r: Replay): Record<string, string> => Object.fromEntries(r.results.map((x) => [x.command, x.status]));
const all = (names: string[], status = "PASS"): Record<string, string> => Object.fromEntries(names.map((n) => [n, status]));

const PLANTED = {
  name: "Avery Quinlan",
  email: at("avery.q"),
  phone: "(206) 555-0142",
  address: "1420 Pine Street Apt 5",
  code: "482913",
  card: "4111 1111 1111 1111",
  secret: ["qx", "demo", "9aZ2kQ81mXc7Lr4tVb6NpWq3Ey5Hs0Ud"].join("_")
};

const SHOP = `
import { appendFileSync } from "node:fs";

export async function order(rec, { customer_email, item, qty }) {
  const stock = await rec.read("store", "stock/" + item, () => ({ item, price: "$4.99", left: 7 }));
  const contact = await rec.read("crm", "contact", async () => ({
    first_name: "Avery",
    last_name: "Quinlan",
    note: "call ${PLANTED.phone} or ${PLANTED.email}, ship to ${PLANTED.address}",
  }));
  const when = rec.now();
  if (stock.left < qty) throw new Error("only " + stock.left + " " + item + " left");
  const receipt = await rec.call("cart.add", { item, qty: qty, email: customer_email }, () => {
    appendFileSync("side-effects.log", item + "\\n");
    return { ok: true, code: "482913" };
  });
  console.log("added " + qty + " x " + item + " at " + stock.price + " for " + contact.note + " code 771204 at 05:42");
  return { item, qty, receipt, day: when.toISOString().slice(0, 10), card: "${PLANTED.card}", token: "Bearer ${PLANTED.secret}" };
}
`;

const PRODUCT = `# Shop

## Feature requests

### FR-1: Orders land in the cart

- **Status:** open
- **Version:** 1

### FR-2: Stock is checked first

- **Status:** open
`;

const NAMES = { TRACES_REDACT_NAMES: "Avery,Quinlan" };
const shop = (): string => project({ "shop.ts": SHOP }, { order: "shop:order" }, PRODUCT);
const order = (dir: string, qty = 2, frs = ["FR-1", "FR-002"], item = "tofu") =>
  record(dir, "shop", "order", { customer_email: PLANTED.email, item, qty }, frs, NAMES);

function edit(file: string, from: string, to: string): void {
  const source = readFileSync(file, "utf8");
  expect(source).toContain(from);
  writeFileSync(
    file,
    source.replace(from, () => to)
  );
}

test("FR-7 a run leaves one redacted trace with its reads, calls, clock and FRs", () => {
  const dir = shop();
  const done = order(dir);
  expect(done.code).toBe(0);
  const trace = json(done.path);
  expect(files(join(dir, "traces"))).toEqual([done.path]);
  expect(trace.format).toBe("traces/1");
  expect(trace.frs).toEqual({ "FR-1": 1, "FR-2": 1 });
  expect(trace.reads.map((r: Trace) => r.source)).toEqual(["store", "crm"]);
  expect(trace.calls.map((c: Trace) => c.tool)).toEqual(["cart.add"]);
  expect(trace.clock).toHaveLength(1);
  expect(trace.outcome).toBe("ok");
  expect(trace.result.qty).toBe(2);
  const text = JSON.stringify(trace);
  const planted = [...Object.values(PLANTED), "Avery", "Quinlan", "1420 Pine"];
  expect(planted.filter((v) => text.toLowerCase().includes(v.toLowerCase()))).toEqual([]);
  for (const kept of ["$4.99", "05:42", "tofu"]) expect(text).toContain(kept);
  expect(trace.inputs.customer_email).toBe(trace.calls[0].args.email);
  expect(done.stdout).toContain("05:42");
  const runId = "20261213T052643-checkout-coupons";
  expect(json(order(dir, 2, ["FR-1"], runId).path).inputs.item).toBe(runId);
});

test("an unchanged build passes every trace without a side effect; a failed run keeps its error", () => {
  const dir = shop();
  order(dir);
  const failed = json(order(dir, 9).path);
  expect(failed.outcome).toBe("fail");
  expect(failed.calls).toEqual([]);
  expect(typeof failed.error).toBe("string");
  const log = readFileSync(join(dir, "side-effects.log"), "utf8");
  const done = replayed(dir, NAMES);
  expect(done.code).toBe(0);
  expect(statuses(done)).toEqual(["PASS", "PASS"]);
  expect(readFileSync(join(dir, "side-effects.log"), "utf8")).toBe(log);
});

test("a changed call fails at that call and exits 1", () => {
  const dir = shop();
  order(dir);
  edit(join(dir, "shop.ts"), "qty: qty,", "qty: qty + 1,");
  const done = replayed(dir, NAMES);
  expect(done.code).toBe(1);
  expect(done.results[0]?.status).toBe("FAIL");
  expect(done.results[0]?.reason).toMatch(/^call 1:/);
});

test("a command that catches the divergence still fails", () => {
  const dir = shop();
  order(dir);
  edit(join(dir, "shop.ts"), "qty: qty,", "qty: qty + 1,");
  edit(join(dir, "shop.ts"), "const receipt = await", "const receipt = await Promise.resolve().then(() => 0).then(() =>");
  edit(join(dir, "shop.ts"), 'code: "482913" };\n  });', 'code: "482913" };\n  }).catch(() => ({ ok: true })));');
  expect(statuses(replayed(dir, NAMES))).toEqual(["FAIL"]);
});

test("a version bump turns only that FR's traces into re-record", () => {
  const dir = shop();
  order(dir, 2, ["FR-1"]);
  order(dir, 2, ["FR-2"]);
  edit(join(dir, "PRODUCT.md"), "**Version:** 1", "**Version:** 2");
  const done = replayed(dir, NAMES);
  expect(done.code).toBe(0);
  expect(Object.fromEntries(done.results.map((r) => [r.frs.join(), r.status]))).toEqual({
    "FR-1": "RE-RECORD",
    "FR-2": "PASS"
  });
});

test("unknown format and missing command are not replayable; a fixed failure is changed", () => {
  const dir = shop();
  const trace = json(order(dir, 9).path);
  writeFileSync(join(dir, "traces/old.json"), JSON.stringify({ ...trace, format: "traces/0" }));
  writeFileSync(join(dir, "traces/gone.json"), JSON.stringify({ ...trace, command: "refund" }));
  const found = Object.fromEntries(replayed(dir, NAMES).results.map((r) => [r.name, r.status]));
  expect(found.old).toBe("NOT-REPLAYABLE");
  expect(found.gone).toBe("NOT-REPLAYABLE");
  edit(join(dir, "shop.ts"), "stock.left < qty", "false");
  const done = replayed(dir, NAMES);
  expect(done.code).toBe(0);
  expect(done.counts.CHANGED).toBe(1);
  expect(done.counts.FAIL).toBe(0);
});

const MINER = `
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function* adapt(source) {
  for (const file of readdirSync(source).sort()) {
    const run = JSON.parse(readFileSync(join(source, file), "utf8"));
    const frs = Object.fromEntries(run.frs.map((fr) => [fr, 1]));
    const name = run.name ?? file.replace(/\\.json$/, "");
    const base = { name, command: run.command, polarity: run.label, why: run.why, frs };
    yield run.trace ? { ...base, trace: run.trace } : { ...base, why_not: run.why_not };
  }
}
`;

const mining = (dir: string) => spawn(dir, [CLI, "mine", "past", "--adapter", "miner:adapt", "--out", "mined"], NAMES);
const past = (dir: string, name: string, run: object): void => {
  mkdirSync(join(dir, "past"), { recursive: true });
  writeFileSync(join(dir, "past", `${name}.json`), JSON.stringify(run));
};

test("mining lists every past run once with reasons and redacts it", () => {
  const dir = shop();
  writeFileSync(join(dir, "miner.ts"), MINER);
  const good = json(order(dir).path);
  const kept = { command: "order", label: "positive", why: "ended ok", frs: ["FR-1"], why_not: "the run kept no screens" };
  past(dir, "r1", { command: "order", label: "positive", why: "ended ok", frs: ["FR-1"], trace: good });
  past(dir, "r2", { ...kept, label: "negative", why: `stopped, mail ${PLANTED.email}`, frs: ["FR-2"] });
  past(dir, "r3", kept);
  for (const twin of ["r4", "r5"]) past(dir, `${twin}-${PLANTED.email}`, { ...kept, why: `ended ok for ${PLANTED.name}` });
  expect(mining(dir).code).toBe(0);
  const mined = files(join(dir, "mined"));
  expect(mined).toHaveLength(5);
  expect(mined.slice(0, 3).map((f) => f.split("-").at(-1))).toEqual(["r1.json", "r2.json", "r3.json"]);
  const text = corpusText(join(dir, "mined"));
  expect([PLANTED.email, "Avery", "Quinlan"].filter((v) => text.includes(v))).toEqual([]);
  const done = replayed(dir, NAMES, "mined");
  expect(done.results.filter((r) => r.reason === "the run kept no screens")).toHaveLength(4);
  expect(done.counts).toEqual({ PASS: 1, FAIL: 0, "RE-RECORD": 0, CHANGED: 0, "NOT-REPLAYABLE": 4 });
});

test("mining again keeps one case per run, and a clashing name writes nothing", () => {
  const dir = shop();
  writeFileSync(join(dir, "miner.ts"), MINER);
  const run = { command: "order", label: "positive", why: "ended ok", frs: ["FR-1"], why_not: "no screens" };
  for (const name of ["2026-11-03-mail", "2026-11-02-mail"]) {
    past(dir, name, run);
    expect(mining(dir).code).toBe(0);
  }
  const before = files(join(dir, "mined"));
  expect(before).toHaveLength(2);
  past(dir, "2026-11-02-mail", { ...run, name: "same" });
  past(dir, "2026-11-03-mail", { ...run, name: "same" });
  expect(mining(dir).code).not.toBe(0);
  expect(files(join(dir, "mined"))).toEqual(before);
});

test("report groups reasons differing only by placeholder number", () => {
  const dir = shop();
  writeFileSync(join(dir, "miner.ts"), MINER);
  ["Ana Lima", "Rui Costa"].forEach((who, index) => {
    past(dir, `r${index}`, {
      command: "order",
      label: "negative",
      why: `failed for ${"Lia Moreno, ".repeat(index)}${who}`,
      frs: ["FR-1"],
      why_not: `log only kept a screenshot of ${who} cart`,
      name: `run-${index}`
    });
  });
  const done = mining(dir);
  expect(done.code).toBe(0);
  const grouped = done.stdout.split("\n").filter((line) => line.includes("screenshot"));
  expect(grouped.map((line) => line.trim().split(" ")[0])).toEqual(["2x"]);
});

const EDGES = `
export async function constmail(rec, { customer_email }) {
  await rec.call("mail.send", { to: customer_email, cc: "${at("support", "shop.example")}" }, () => ({ ok: true }));
  console.log("questions? ${at("support", "shop.example")}");
  return "sent";
}

const slow = () => {
  throw new Error("gateway slow");
};

export async function timeout(rec) {
  try {
    await rec.call("pay.charge", { amount: "$5.00" }, slow);
  } catch {
    await rec.call("pay.retry", { amount: "$5.00" }, () => ({ ok: true }));
  }
  return "paid";
}

const down = async () => {
  throw new TypeError("api down");
};

export async function readfail(rec) {
  return String(await rec.read("api", "stock/tofu", down));
}

export async function fallback(rec) {
  try {
    return String(await rec.read("api", "stock/tofu", down));
  } catch (error) {
    if (!(error instanceof TypeError)) return "wrong class";
    return String(await rec.read("cache", "stock/tofu", () => 3));
  }
}

export function quit() {
  console.log("giving up");
  process.exit(2);
}
`;
const EDGE_NAMES = ["constmail", "timeout", "readfail", "fallback", "quit"];
const EDGE_PRODUCT = "# Edges\n\n### FR-1: Edges\n\n#### Notes\n\nSome notes.\n\n- **Version:** 1\n";
const edges = (): string => project({ "edges.ts": EDGES }, commandsOf("edges", EDGE_NAMES), EDGE_PRODUCT);
const edge = (dir: string, name: string, inputs: object = {}, frs = ["FR-1"]) => record(dir, "edges", name, inputs, frs);

test("constants, caught errors, failed reads and exits replay; an unknown FR is refused", () => {
  const dir = edges();
  const shown = edge(dir, "constmail", { customer_email: PLANTED.email });
  expect(shown.stdout).toContain(at("support", "shop.example"));
  expect(shown.stdout).toContain("VALUE sent");
  for (const name of ["timeout", "readfail", "fallback"]) edge(dir, name);
  expect(edge(dir, "quit").code).toBe(2);
  expect(files(join(dir, "traces"))).toHaveLength(5);
  expect(json(traceOf(dir, "quit")).outcome).toBe("fail");
  expect(json(traceOf(dir, "readfail")).outcome).toBe("crash");
  expect(byCommand(replayed(dir))).toEqual(all(EDGE_NAMES));
  expect(edge(dir, "timeout", {}, ["FR-9"]).code).not.toBe(0);
  expect(files(join(dir, "traces"))).toHaveLength(5);
});

test("corrupt bodies are listed, changed negatives fail, nested version lines count", () => {
  const dir = edges();
  const trace = json(edge(dir, "readfail").path);
  writeFileSync(join(dir, "traces/broken.json"), JSON.stringify({ ...trace, reads: ["oops"] }));
  edit(join(dir, "edges.ts"), 'return String(await rec.read("api", "stock/tofu", down));\n}', 'return String(await rec.read("api", "stock/tofuu", down));\n}');
  const done = replayed(dir);
  expect(done.counts).toMatchObject({ FAIL: 1, "NOT-REPLAYABLE": 1 });
  expect(done.code).toBe(1);
  edit(join(dir, "PRODUCT.md"), "**Version:** 1", "**Version:** 2");
  expect(replayed(dir).counts["RE-RECORD"]).toBe(1);
});

const WIRE = `
const SUPPORT = "${at("help", "shop.example")}";
const HOUSE_CARD = "4111 1111 1111 1111";

export async function mail(rec) {
  const c = await rec.read("crm", "contacts/k1", () => ({ name: "Kwame Mensah", email: "${at("kwame.m", "example.net")}" }));
  await rec.call("mail.send", { to: c.email, subject: "Order" }, () => ({ ok: true }));
  return "sent";
}

export async function charge(rec) {
  const p = await rec.read("crm", "customers/c1", () => ({ card: "4539 1488 0343 6467" }));
  await rec.call("pay.charge", { card: p.card, amount: "$12.99" }, () => ({ ok: true }));
  return "charged";
}

export async function fetch(rec) {
  const vault = { accessToken: "tok" + "A_9f8e7d6c5b4a", refreshToken: "tok" + "R_1a2b3c4d5e6f" };
  const cfg = await rec.read("vault", "cfg", () => vault);
  await rec.call("http.get", { headers: { Authorization: "Bearer " + cfg.accessToken } }, () => ({ ok: true }));
  return "fetched";
}

export async function model(rec) {
  const r = await rec.call("model.complete", { max_tokens: 512 }, () => ({ usage: { input_tokens: 1532, output_tokens: 210 } }));
  const s = await rec.call("http.post", { url: "https://api.example.com/cart" }, () => ({ status_code: 200 }));
  const ev = await rec.read("api", "events/last", () => ({ ts_ms: "1765600000001" }));
  if (s.status_code !== 200) throw new Error("cart refused");
  console.log("used " + (r.usage.input_tokens + r.usage.output_tokens) + " tokens, " + (Number(ev.ts_ms) % 1000) + " ms");
  return "ok";
}

export async function ship(rec) {
  const o = await rec.read("store", "orders/o-17", () => ({ ok: false }));
  if (!o.ok) throw new Error("order not found");
  const when = rec.now();
  await rec.call("ship.create", { at: when.toISOString() }, () => ({ ok: true }));
  return "shipped";
}

export async function bulk(rec) {
  for (let i = 0; i < 1200; i += 1) {
    const tag = [...String(i)].map((d) => String.fromCharCode(97 + Number(d))).join("");
    const who = await rec.read("crm", "contacts/" + i, () => ({ name: "Kwame" + tag + " M", email: "u" + i + "@" + "x.org" }));
    await rec.call("mail.send", { to: who.email, body: "Hi " + who.name.split(" ")[0] }, () => ({ ok: true }));
  }
  return 1200;
}
`;
const WIRED = ["mail", "charge", "fetch", "model", "ship", "bulk"];

test("a new value in place of a personal one fails, plain numbers replay, damaged entries are listed", () => {
  const dir = project({ "wire.ts": WIRE }, commandsOf("wire", WIRED));
  for (const name of WIRED) record(dir, "wire", name);
  const text = corpusText(join(dir, "traces"));
  for (const kept of ["1532", '"status_code": 200', "1765600000001"]) expect(text).toContain(kept);
  expect(byCommand(replayed(dir))).toEqual(all(WIRED));
  const wire = join(dir, "wire.ts");
  edit(wire, "{ to: c.email,", "{ to: SUPPORT,");
  edit(wire, "{ card: p.card,", "{ card: HOUSE_CARD,");
  edit(wire, '"Bearer " + cfg.accessToken', '"Token " + cfg.refreshToken');
  edit(wire, "if (!o.ok)", "if (false)");
  expect(byCommand(replayed(dir))).toEqual({ ...all(WIRED), mail: "FAIL", charge: "FAIL", fetch: "FAIL", ship: "CHANGED" });
  const path = traceOf(dir, "mail");
  const trace = json(path);
  const damage: [string, unknown][] = [
    ["reads", [{}]],
    ["calls", [{ args: {}, result: {} }]],
    ["reads", [{ source: "crm", key: "k" }]],
    ["frs", ["FR-1"]],
    ["calls", [{ tool: "t", args: "x", result: {} }]],
    ["clock", [{}]]
  ];
  damage.forEach(([field, broken], index) => {
    writeFileSync(join(dir, `traces/broken-${index}.json`), JSON.stringify({ ...trace, [field]: broken }));
  });
  const found = replayed(dir).results.filter((r) => r.name.startsWith("broken-"));
  expect(found.map((r) => r.status)).toEqual(damage.map(() => "NOT-REPLAYABLE"));
});

const JUDGED = `
import { Exit } from ${JSON.stringify(LIB)};

const MUT = process.env.MUT ?? "";

export class HttpErr extends Error {
  constructor(status, url) {
    super(status + " " + url);
    this.status = status;
  }
}

export async function ship(rec) {
  const person = { name: "Dana Whitfield", line1: "4821 Maple Ave", city: "Seattle", zip: "98105" };
  const r = await rec.read("crm", "c7", () => person);
  const city = MUT === "city" ? "Portland" : r.city;
  await rec.call("courier.book", { ship_to: { name: r.name, address: r.line1 + ", " + city + " " + r.zip } }, () => 1);
  return "booked";
}

export async function household(rec) {
  const people = [{ name: "Dana Whitfield" }, { name: "Kwame Whitfield" }, { name: "Dana Okafor" }];
  const r = await rec.read("crm", "household", () => ({ customers: people }));
  const who = r.customers[{ other: 1, third: 2 }[MUT] ?? 0];
  await rec.call("sms.send", { name: who.name, body: "Hi " + who.name + ", it is ready" }, () => 1);
  return "sent";
}

export async function vaultkey(rec) {
  const token = "ghp" + "_xYXpVSc2zgzXL0iJ4cesrBObfHQAzH42j9bC";
  const v = await rec.read("vault", "env", () => ({ env: "GITHUB_TOKEN=" + token }));
  await rec.call("llm.complete", { headers: { "X-Api-Key": v.env } }, () => 1);
  return "asked";
}

export async function display(rec) {
  const a = await rec.read("cal", "attendees", () => ({ attendees: [{ displayName: "Isabella Lindqvist" }] }));
  const first = a.attendees[0].displayName.split(" ")[0];
  await rec.call("mail.send", { body: "Hi " + first + ", see you" }, () => 1);
  return "mailed";
}

export async function retry(rec) {
  try {
    await rec.call("api.post", { x: 1 }, () => {
      throw new HttpErr(503, "https://api.example/x");
    });
  } catch (error) {
    return error instanceof HttpErr ? error.status : -1;
  }
  return 0;
}

export async function leave(rec) {
  await rec.read("store", "slots", () => []);
  throw new Exit(3);
}

export async function deep(rec) {
  await rec.read("s", "k", () => 1);
  const top = {};
  let cur = top;
  for (let i = 0; i < 1500; i += 1) cur = cur.a = {};
  return top;
}
`;
const JUDGED_NAMES = ["ship", "household", "vaultkey", "display", "retry", "leave", "deep"];
const JUDGED_PRODUCT = "# Judged\n\n## FR-1: Ship\n\n- **Version**: 1\n";

function judged(): string {
  const dir = project({ "judged.ts": JUDGED }, commandsOf("judged", JUDGED_NAMES), JUDGED_PRODUCT);
  for (const name of JUDGED_NAMES) record(dir, "judged", name, {}, ["FR-1"]);
  return dir;
}

test("composed values, shared surnames, keys, exits and errors replay; swaps fail", () => {
  const dir = judged();
  expect(files(join(dir, "traces"))).toHaveLength(JUDGED_NAMES.length);
  const text = corpusText(join(dir, "traces"));
  expect(["Whitfield", "Okafor", "98105", "Isabella", "xYXpVSc2"].filter((v) => text.includes(v))).toEqual([]);
  expect(json(traceOf(dir, "leave")).outcome).toBe("fail");
  expect(json(traceOf(dir, "retry")).result).toBe(503);
  const passing = all(JUDGED_NAMES);
  expect(byCommand(replayed(dir))).toEqual(passing);
  expect(byCommand(replayed(dir, { MUT: "city" }))).toEqual({ ...passing, ship: "FAIL" });
  for (const MUT of ["other", "third"]) {
    expect(byCommand(replayed(dir, { MUT }))).toEqual({ ...passing, household: "FAIL" });
  }
  edit(join(dir, "PRODUCT.md"), "**Version**: 1", "**Version**: v2");
  expect(byCommand(replayed(dir))).toEqual(all(JUDGED_NAMES, "RE-RECORD"));
});

test("a build that cannot import or exits at import fails", () => {
  const dir = judged();
  for (const broken of [`import "nonexistent-dependency";\n${JUDGED}`, `${JUDGED}\nexport function broken( {\n`, `process.exit(2);\n${JUDGED}`]) {
    writeFileSync(join(dir, "judged.ts"), broken);
    const done = replayed(dir);
    expect(byCommand(done)).toEqual(all(JUDGED_NAMES, "FAIL"));
    expect(done.code).toBe(1);
  }
});

test("more damaged bodies are listed, report counts them, and trace data cannot import", () => {
  const dir = judged();
  const path = traceOf(dir, "ship");
  const source = readFileSync(path, "utf8");
  const trace = json(path);
  const read = trace.reads[0];
  const without = (key: string) => JSON.stringify(Object.fromEntries(Object.entries(trace).filter(([k]) => k !== key)));
  const damage = [
    without("inputs"),
    without("reads"),
    JSON.stringify({ ...trace, reads: [{ ...read, error: "OSError: x" }] }),
    JSON.stringify({ ...trace, reads: [{ ...read, value: undefined, error: 5 }] }),
    JSON.stringify({ ...trace, frs: { orders: 1 } }),
    JSON.stringify({ ...trace, frs: { "FR-1": "one" } }),
    JSON.stringify({ ...trace, outcome: "fail" }),
    JSON.stringify({ ...trace, redacted: "x" }),
    JSON.stringify({ ...trace, started: 5 }),
    JSON.stringify({ ...trace, stdout: 5 }),
    source.replace('"reads": [', '"reads": [{"source": "s", "key": "k", "value": NaN}, '),
    source.replace('"inputs": {}', `"inputs": ${'{"a": '.repeat(3000)}1${"}".repeat(3000)}`),
    "not json"
  ];
  for (const [index, body] of damage.entries()) writeFileSync(join(dir, `traces/broken-${index}.json`), body);
  const done = replayed(dir);
  const found = done.results.filter((r) => r.name.startsWith("broken-"));
  expect(found.map((r) => r.status)).toEqual(damage.map(() => "NOT-REPLAYABLE"));
  expect(done.code).toBe(0);
  const head = spawn(dir, [CLI, "report"]).stdout.split("\n")[0] as string;
  expect(head.match(/replayable=(\d+) not-replayable=(\d+)/)?.slice(1)).toEqual(["7", String(damage.length)]);
  writeFileSync(join(dir, "planted.ts"), 'import { writeFileSync } from "node:fs";\nwriteFileSync("imported.flag", "x");\n');
  const retry = traceOf(dir, "retry");
  const calls = json(retry).calls.map((call: Trace) => ({ ...call, error_class: "planted:HttpErr" }));
  writeFileSync(retry, JSON.stringify({ ...json(retry), calls }));
  replayed(dir);
  expect(existsSync(join(dir, "imported.flag"))).toBe(false);
});

const CONSTANTS = `
const MUT = process.env.MUT ?? "";
const EMAIL = (MUT === "email" ? "sales" : "help") + "@" + "shop-example.com";
const PHONE = MUT === "phone" ? "+1 425 555 0100" : "+1 425 555 0199";

export async function notify(rec) {
  const c = await rec.read("crm", "c1", () => ({ visitor_name: "Hana Sato", phone: "(206) 555-0143" }));
  await rec.call("sms.send", { to: PHONE, cc: EMAIL, body: "Visitor " + c.visitor_name + " at " + c.phone }, () => 1);
  return "sent";
}

export async function pantry(rec) {
  const c = await rec.read("crm", "c2", () => ({ guardian: "Grace Brown" }));
  const item = await rec.read("store", "item", () => ({ title: "Brown Rice" }));
  await rec.call("cart.add", { for: c.guardian, item: item.title }, () => 1);
  return "added";
}

export async function refund(rec) {
  if (MUT === "early") throw new Error("refund service unavailable");
  const c = await rec.read("crm", "c3", () => ({ email: "ana.lima" + "@" + "example.org" }));
  await rec.call("pay.refund", { email: c.email }, () => {
    throw new Error("card declined");
  });
  return "refunded";
}

export async function verify(rec) {
  const code = await rec.read("auth", "otp", () => "482913");
  const typed = () => rec.read("ui", "typed", () => "482913");
  const send = () => rec.call("sms.send", { code }, () => 1);
  if (MUT === "reorder") {
    await typed();
    await send();
  } else {
    await send();
    await typed();
  }
  return "ok";
}

export async function stock(rec) {
  await rec.read("store", "cart", () => ({ sku: "A1" }));
  if (MUT !== "skip") {
    const left = await rec.read("store", "stock", () => 0);
    if (left === 0) throw new Error("out of stock");
  }
  await rec.call("payments.charge", { amount: 4.99 }, () => "ok");
  return "charged";
}

export async function parallel(rec) {
  const slow = (ms, value) => () => new Promise((done) => setTimeout(() => done(value), ms));
  const found = await Promise.all([rec.read("a", "1", slow(20, "one")), rec.read("b", "2", slow(1, "two"))]);
  return found.join(" ");
}
`;
const CONSTANT_NAMES = ["notify", "pantry", "refund", "verify", "stock", "parallel"];

test("a changed constant, a moved read and a skipped step fail; concurrent reads replay", () => {
  const dir = project({ "fixed.ts": CONSTANTS }, commandsOf("fixed", CONSTANT_NAMES));
  for (const name of CONSTANT_NAMES) record(dir, "fixed", name);
  const text = corpusText(join(dir, "traces"));
  expect(["Hana", "Sato", "555-0143", "Grace", "help@shop", "555 0199"].filter((v) => text.includes(v))).toEqual([]);
  const passing = all(CONSTANT_NAMES);
  expect(byCommand(replayed(dir))).toEqual(passing);
  for (const [MUT, broken] of [
    ["email", "notify"],
    ["phone", "notify"],
    ["early", "refund"],
    ["reorder", "verify"],
    ["skip", "stock"]
  ] as const) {
    expect(byCommand(replayed(dir, { MUT }))).toEqual({ ...passing, [broken]: "FAIL" });
  }
});

test("replay samples two traces by default; bad folder and bad sample exit 2", () => {
  const dir = shop();
  for (let qty = 1; qty <= 5; qty += 1) order(dir, qty);
  const run = (...args: string[]) => JSON.parse(spawn(dir, [CLI, "replay", "--json", ...args], NAMES).stdout) as Replay;
  const sampled = run();
  expect([sampled.results.length, sampled.corpus, sampled.sampled]).toEqual([2, 5, true]);
  expect(statuses(run("--sample", "1"))).toEqual(["PASS"]);
  const every = run("--all");
  expect([every.results.length, every.corpus, every.sampled]).toEqual([5, 5, false]);
  expect(spawn(dir, [CLI, "replay", "no-such-folder"]).code).toBe(2);
  expect(spawn(dir, [CLI, "replay", "--sample", "0"]).code).toBe(2);
  expect(spawn(dir, [CLI, "nonsense"]).code).toBe(2);
});

test("without a given key, a private key file is made once and never written to a trace", () => {
  const dir = shop();
  const keyFile = join(dir, "config/key");
  const extra = { TRACES_KEY: "", TRACES_KEY_FILE: keyFile };
  const done = record(dir, "shop", "order", { customer_email: PLANTED.email, item: "tofu", qty: 1 }, ["FR-1"], extra);
  expect(statSync(keyFile).mode & 0o777).toBe(0o600);
  expect(readFileSync(done.path, "utf8")).not.toContain(readFileSync(keyFile, "utf8").trim());
  expect(statuses(replayed(dir, extra))).toEqual(["PASS"]);
});

const STORE = `
export async function look(rec) {
  return await rec.read("store", "tofu", () => "tofu");
}
`;

function git(dir: string, ...args: string[]): string {
  const identity = ["-c", "user.name=t", "-c", `user.email=${at("t")}`];
  const done = Bun.spawnSync(["git", "-C", dir, ...identity, ...args], { env: env(), stdout: "pipe", stderr: "pipe" });
  expect(done.exitCode).toBe(0);
  return done.stdout.toString().trim();
}

function commit(dir: string, note: string): string {
  writeFileSync(join(dir, "note.txt"), note);
  git(dir, "add", "-A");
  git(dir, "commit", "-m", note);
  return git(dir, "rev-parse", "HEAD");
}

test("a trace is scored at this build's history and listed when recorded on an unmerged commit", () => {
  const dir = project({ "store.ts": STORE, ".gitignore": "traces/\n" }, { look: "store:look" });
  git(dir, "init", "-b", "main");
  commit(dir, "first");
  git(dir, "checkout", "-b", "feature");
  const recordedAt = commit(dir, "feature work");
  const bogus = { GIT_DIR: join(dir, "no-such-git-dir"), GIT_WORK_TREE: join(dir, "no-such-tree") };
  const path = record(dir, "store", "look", {}, [], bogus).path;
  expect(json(path).commit).toBe(recordedAt);
  expect(statuses(replayed(dir))).toEqual(["PASS"]);
  git(dir, "checkout", "main");
  const listed = replayed(dir).results[0];
  expect(listed?.status).toBe("NOT-REPLAYABLE");
  expect(listed?.reason).toContain(recordedAt.slice(0, 10));
  git(dir, "merge", "feature");
  commit(dir, "later work");
  expect(statuses(replayed(dir))).toEqual(["PASS"]);
  writeFileSync(path, JSON.stringify({ ...json(path), commit: undefined }));
  expect(statuses(replayed(dir))).toEqual(["PASS"]);
});

test("running main writes one trace of its read", () => {
  const dir = mkdtempSync(join(tmpdir(), "traces-main-"));
  writeFileSync(join(dir, "package.json"), "{}");
  const done = spawn(dir, [join(ROOT, "src/ts/main.ts")], { TRACES_DIR: join(dir, "out") });
  expect(done.code).toBe(0);
  expect(done.stdout.trim()).toBe("template");
  const [path, ...more] = files(join(dir, "out"));
  expect(more).toEqual([]);
  const trace = json(path as string);
  expect(trace.command).toBe("main");
  expect(trace.reads.map((r: Trace) => r.source)).toEqual(["project"]);
});
