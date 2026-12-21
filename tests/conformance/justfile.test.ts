import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import manifest from "../../tools/binaries.toml";

const FRONT_DOOR = ["build", "test", "release"];
const LOGIC = /[|;&<>`]|\bif\b|\bfor\b|\bwhile\b/;

function bodies(): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  let current = "";
  for (const line of readFileSync("justfile", "utf8").split("\n")) {
    if (line && !/^\s/.test(line)) {
      current = /^([a-z][\w-]*)[^:\n]*:\s*$/.exec(line)?.[1] ?? "";
      if (current) found[current] = [];
    } else if (current && line.trim()) {
      found[current]?.push(line.trim());
    }
  }
  return found;
}

test("the justfile defines the front door recipes", () => {
  expect(Object.keys(bodies())).toEqual(expect.arrayContaining(FRONT_DOOR));
});

test("each front door recipe is one call without logic", () => {
  const all = bodies();
  for (const name of FRONT_DOOR) {
    const body = all[name] ?? [];
    expect([name, body.length]).toEqual([name, 1]);
    expect([name, LOGIC.test(body[0] ?? "")]).toEqual([name, false]);
  }
});

test("just is pinned in the binary manifest", () => {
  const just = (manifest as Record<string, { checksums: string; assets: Record<string, string> }>)["just"];
  if (!just) throw new Error("just is missing from tools/binaries.toml");
  expect(just.checksums).toBe("SHA256SUMS");
  expect(Object.keys(just.assets)).toEqual(expect.arrayContaining(["darwin-arm64", "linux-x86_64"]));
});
