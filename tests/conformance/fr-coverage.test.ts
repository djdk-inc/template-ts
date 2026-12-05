import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const FENCE = /^```[\s\S]*?^```/gm;
const FR_BLOCK = /^#{2,4} (FR-\d+)\b([\s\S]*?)(?=^#{1,4} |(?![\s\S]))/gm;
const DONE = /\*\*Status:\*\*\s*done\b/i;

export function shippedFrs(product: string): string[] {
  return [...product.replace(FENCE, "").matchAll(FR_BLOCK)].filter((m) => DONE.test(m[2] ?? "")).map((m) => m[1] ?? "");
}

function evidence(): string {
  const files = [...new Bun.Glob("{tests,evals}/**/*.ts").scanSync(".")].filter((f) => !f.startsWith("tests/conformance/"));
  return files.map((f) => readFileSync(f, "utf8")).join("\n");
}

test("every shipped FR is named by a test or eval", () => {
  const frs = shippedFrs(readFileSync("PRODUCT.md", "utf8"));
  const corpus = evidence();
  const uncovered = frs.filter((fr) => !corpus.includes(fr));
  console.log(`FR coverage: ${frs.length - uncovered.length}/${frs.length} shipped FRs named by a test or eval`);
  expect(uncovered).toEqual([]);
});

test("the parser sees shipped FRs and skips examples", () => {
  const sample =
    "```md\n### FR-000: example\n- **Status:** done\n```\n\n### FR-001: real\n\n- **Status:** done\n\n### FR-002: later\n\n- **Status:** proposed\n";
  expect(shippedFrs(sample)).toEqual(["FR-001"]);
});
