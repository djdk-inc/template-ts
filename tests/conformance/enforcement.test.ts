import { expect, test } from "bun:test";
import { existsSync } from "node:fs";

type Entry = { name: string; enforced_by?: string[]; prose_reason?: string };
type Map = { directives_through: number; directive: Record<string, Entry> };

const map = Bun.TOML.parse(await Bun.file("enforcement.toml").text()) as Map;
const entries = Object.entries(map.directive).map(([key, entry]) => [Number(key), entry] as const);

test("every directive has an entry", () => {
  const present = new Set(entries.map(([n]) => n));
  const missing = Array.from({ length: map.directives_through }, (_, i) => i + 1).filter((n) => !present.has(n));
  expect(missing).toEqual([]);
});

test("every mechanism exists", () => {
  const dangling = entries.flatMap(([n, e]) => (e.enforced_by ?? []).filter((p) => !existsSync(p.split("::")[0] ?? p)).map((p) => `${n}: ${p}`));
  expect(dangling).toEqual([]);
});

test("prose-only directives name a reason", () => {
  const unexplained = entries.filter(([, e]) => (e.enforced_by ?? []).length === 0 && !e.prose_reason).map(([n]) => n);
  expect(unexplained).toEqual([]);
});

test("coverage is reported", () => {
  const byCode = entries.filter(([, e]) => (e.enforced_by ?? []).length > 0);
  const prose = entries.filter(([, e]) => (e.enforced_by ?? []).length === 0).map(([n]) => n);
  console.log(`enforced by code: ${byCode.length}/${entries.length}; prose-only: ${prose.join(", ")}`);
  expect(byCode.length + prose.length).toBe(entries.length);
});
