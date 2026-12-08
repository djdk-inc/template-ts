import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { freePort } from "../support/free-port";

const FIXED = /\b(?:listen|serve)\(\s*\{?\s*(?:port:\s*)?[1-9]\d{2,4}\b/;
const WINDOW = /Math\.random\(\)[^;\n]*\bport/i;

test("free ports are OS-assigned", () => {
  const ports = Array.from({ length: 5 }, () => freePort());
  expect(ports.every((p) => p > 0 && p < 65536)).toBe(true);
});

test("no test binds a fixed port or a random window", () => {
  const offenders = [...new Bun.Glob("tests/**/*.ts").scanSync(".")]
    .filter((f) => !f.endsWith("ports.test.ts"))
    .filter((f) => {
      const text = readFileSync(f, "utf8");
      return FIXED.test(text) || WINDOW.test(text);
    });
  expect(offenders).toEqual([]);
});
