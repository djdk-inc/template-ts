import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { COMMITS, SEMGREP_RULES, commitRecord, planFor, pushedCommits, semgrep, skipped } from "../../scripts/gate";

const ROOT = path.resolve(import.meta.dir, "..", "..");
const AT = "@";
const CANARIES: Record<string, string> = {
  "personal-email-address": `author: someone <someone${AT}gmail.com>\n`,
  "home-directory-path": `${["", "Users", "someone", "project"].join("/")}\n`
};
const CLEAN = `author: owner <5825474+owner${AT}users.noreply.github.com>\ncommitter: Claude <noreply${AT}anthropic.com>\n`;
const SCAN_TIMEOUT = 300_000;

function scratch(): string {
  return mkdtempSync(path.join(tmpdir(), "identity-"));
}

function scan(file: string, owner: string) {
  const step = semgrep([file], owner);
  const r = Bun.spawnSync(step.cmd, { cwd: ROOT, env: { ...process.env, ...step.env }, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
}

function git(args: string[]): string {
  return Bun.spawnSync(["git", ...args], { cwd: ROOT, stdout: "pipe" }).stdout.toString().trim();
}

test(
  "every identity rule flags its canary and a noreply identity passes",
  () => {
    const ids = [...readFileSync(path.join(ROOT, SEMGREP_RULES), "utf8").matchAll(/^\s*-\s+id:\s*(\S+)/gm)].map((m) => m[1]);
    expect(ids.sort()).toEqual(Object.keys(CANARIES).sort());
    const dir = scratch();
    const missing = path.join(dir, "no-owner-rules.yml");
    for (const [rule, text] of Object.entries(CANARIES)) {
      const canary = path.join(dir, `${rule}.md`);
      writeFileSync(canary, text);
      const r = scan(canary, missing);
      expect(r.code, `${rule} let its canary through`).not.toBe(0);
      expect(r.out).toContain(rule);
    }
    const clean = path.join(dir, "clean.md");
    writeFileSync(clean, CLEAN);
    expect(scan(clean, missing).code).toBe(0);
  },
  SCAN_TIMEOUT
);

test(
  "the owner's private rules join the scan and their absence is named",
  () => {
    const dir = scratch();
    const owner = path.join(dir, "owner.yml");
    writeFileSync(
      owner,
      "rules:\n  - id: owner-identity\n    languages: [generic]\n    severity: ERROR\n    message: names the owner\n    pattern-regex: (?i)\\bjane roe\\b\n"
    );
    const canary = path.join(dir, "notes.md");
    writeFileSync(canary, "Written by Jane Roe.\n");
    const r = scan(canary, owner);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("names the owner");
    expect(skipped(owner)).toEqual([]);
    const absent = skipped(path.join(dir, "absent.yml"));
    expect(absent).toHaveLength(1);
    expect(absent[0]).toStartWith("owner rules — none at ");
    expect(absent[0]).toEndWith("absent.yml");
  },
  SCAN_TIMEOUT
);

test("a documents-only push is scanned with its commits", () => {
  const plan = planFor(["README.md", "docs/README.md"], false, "origin/main");
  expect(plan.selection).toBe("documents");
  expect(plan.steps.map((s) => s.name)).toEqual(["semgrep"]);
  expect(plan.steps[0]?.cmd.slice(-3)).toEqual(["README.md", "docs/README.md", COMMITS]);
});

test("the commit record holds every author and committer", () => {
  const count = Number(git(["rev-list", "--count", "HEAD"]));
  expect(pushedCommits("refs/heads/no-such-base").match(/^author: /gm)).toHaveLength(count);
  const record = path.join(scratch(), "commits.txt");
  commitRecord("refs/heads/no-such-base", record);
  const text = readFileSync(record, "utf8");
  expect(text.match(/^author: /gm)).toHaveLength(count);
  expect(text.match(/^committer: /gm)).toHaveLength(count);
});
