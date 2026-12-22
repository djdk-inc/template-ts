import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const RULES = [
  "version-missing",
  "toml-comments",
  "typescript-only",
  "src-layout",
  "second-config-home",
  "config-is-toml",
  "data-bundled",
  "file-too-big",
  "backup-copy",
  "claude-shim",
  "placeholder",
  "diff-unreadable",
  "src-without-reason",
  "new-file-without-history",
  "docs-only-bump"
] as const;
export type Rule = (typeof RULES)[number];
export type Failure = { rule: Rule; path: string; found?: string };

const LANGUAGE_ROOTS = ["src/", "tests/", "evals/", "scripts/"];
const NOT_TYPESCRIPT = [".js", ".mjs", ".cjs", ".jsx", ".py"];
const SRC_LANGUAGES: Record<string, string[]> = { ts: [".ts", ".tsx", ".html", ".css"] };
const SECOND_CONFIG_HOMES = [
  /(^|\/)\.eslintrc(\..+)?$/,
  /^eslint\.config\.\w+$/,
  /(^|\/)\.prettierrc(\..+)?$/,
  /^(jest|vitest)\.config\.\w+$/,
  /^biome\.jsonc$/,
  /^lefthook\.ya?ml$/,
  /^\.pre-commit-config\.yaml$/
];
const NOT_TOML = [".ini", ".cfg", ".conf", ".xml", ".properties"];
const TOOL_YAML = /^(sgconfig\.yml|rules\/[^/]+\.yml|\.github\/.+\.ya?ml)$/;
const DATA = /\.(jsonl|csv|tsv|parquet|sqlite3?|db|pkl|pickle|npy|npz|h5|wav|mp3|m4a|onnx)$/;
const DATA_HOMES = ["tests/", "evals/"];
const BACKUP = /(\.(bak|orig|old|swp)$|~$|\.bak\.|(^|\/)backups?\/|\.(zip|tar|tgz|gz|bz2|xz|7z|rar)$)/;
const DOCS = /(\.md$|^LICENSE$|^docs\/)/;
const TESTS = /^(tests|evals)\//;
const NEEDS_HISTORY = ["scripts/", "rules/"];
const ALLOWED_COMMENT = /^#:schema |exception:/;
const PLACEHOLDER = /<[A-Z][^<>\n]{2,}>/g;
const CODE = /^```[\s\S]*?^```|`[^`\n]+`/gm;
const TEMPLATE = "template";
const LOCKS = ["bun.lock"];

const GUIDANCE: Record<Rule, string> = {
  "version-missing": "package.json has no version",
  "toml-comments": "remove the comment, or mark it '# exception: <reason>'",
  "typescript-only": "TypeScript only",
  "src-layout": "src/ holds code only, one folder per language (src/ts/...)",
  "second-config-home": "a second config home; keep one (package.json, tsconfig.json, biome.json, baseline.local.toml)",
  "config-is-toml": "human-edited config is TOML (YAML only where a tool requires it)",
  "data-bundled": "data is pointed to, never bundled; keep it in its own home and reference its path",
  "file-too-big": "over repo.max_file_bytes (budgets.toml); point to data, never bundle",
  "backup-copy": "a backup is a git commit, never a copy in the tree",
  "claude-shim": "must be the one line '@AGENTS.md', which imports the rules so the auto-mode reviewer reads them",
  placeholder: "unreplaced placeholder",
  "diff-unreadable": "cannot read the diff; fetch the base and push again",
  "src-without-reason": "src/ changed without PRODUCT.md (behavior) or HISTORY.md (reason) in the same change",
  "new-file-without-history": "new scripts/ or rules/ file without a HISTORY.md section saying why",
  "docs-only-bump": "a docs- or test-only change bumps the version; it moves only at release"
};

export function shown(failure: Failure): string {
  return `${failure.path}: ${failure.rule}: ${GUIDANCE[failure.rule]}${failure.found ? ` (${failure.found})` : ""}`;
}

function git(root: string, args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}

function tracked(root: string): string[] {
  const listed = git(root, ["ls-files", "--cached", "--others", "--exclude-standard"]).split("\n");
  return [...new Set(listed.filter((p) => p && existsSync(path.join(root, p))))].sort();
}

function read(root: string, file: string): string {
  return readFileSync(path.join(root, file), "utf8");
}

export function tomlComments(text: string): { line: number; comment: string }[] {
  const tokens = /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'[^'\n]*'|#[^\n]*/g;
  return [...text.matchAll(tokens)].filter((m) => m[0].startsWith("#")).map((m) => ({ line: text.slice(0, m.index).split("\n").length, comment: m[0] }));
}

export function layoutFailures(paths: string[]): Failure[] {
  return paths.flatMap((p) => {
    const found: Failure[] = [];
    if (LANGUAGE_ROOTS.some((root) => p.startsWith(root)) && NOT_TYPESCRIPT.some((ext) => p.endsWith(ext)) && !p.startsWith("evals/fixtures/")) {
      found.push({ rule: "typescript-only", path: p });
    }
    const parts = p.split("/");
    if (parts[0] === "src") {
      const allowed = parts.length > 2 ? SRC_LANGUAGES[parts[1] as string] : undefined;
      if (!allowed?.some((ext) => p.endsWith(ext))) found.push({ rule: "src-layout", path: p });
    }
    return found;
  });
}

export function configFailures(paths: string[]): Failure[] {
  return paths.flatMap((p): Failure[] => {
    if (SECOND_CONFIG_HOMES.some((home) => home.test(p))) return [{ rule: "second-config-home", path: p }];
    if (NOT_TOML.some((ext) => p.endsWith(ext)) || (/\.ya?ml$/.test(p) && !TOOL_YAML.test(p))) return [{ rule: "config-is-toml", path: p }];
    return [];
  });
}

export function dataFailures(root: string, paths: string[], limit: number): Failure[] {
  return paths.flatMap((p): Failure[] => {
    if (DATA.test(p) && !DATA_HOMES.some((home) => p.startsWith(home))) return [{ rule: "data-bundled", path: p }];
    const size = statSync(path.join(root, p)).size;
    if (!LOCKS.includes(p) && size > limit) return [{ rule: "file-too-big", path: p, found: `${size} > ${limit} bytes` }];
    return [];
  });
}

export function backupFailures(paths: string[]): Failure[] {
  return paths.filter((p) => BACKUP.test(p)).map((p) => ({ rule: "backup-copy", path: p }));
}

export function shimFailures(root: string): Failure[] {
  const shim = path.join(root, "CLAUDE.md");
  const text = existsSync(shim) ? readFileSync(shim, "utf8") : "";
  return text.trim() === "@AGENTS.md" ? [] : [{ rule: "claude-shim", path: "CLAUDE.md" }];
}

export function placeholderFailures(root: string, paths: string[], name: string): Failure[] {
  if (name === TEMPLATE) return [];
  return paths
    .filter((p) => p.endsWith(".md") || p === "LICENSE" || p === "package.json")
    .flatMap((p) => (read(root, p).replace(CODE, "").match(PLACEHOLDER) ?? []).map((found): Failure => ({ rule: "placeholder", path: p, found })));
}

function versionAt(root: string, ref: string | null): string {
  const text = ref ? git(root, ["show", `${ref}:package.json`]) : read(root, "package.json");
  return String((JSON.parse(text) as { version?: string }).version);
}

export function diffFailures(root: string, spec: string): Failure[] {
  const [base, head] = spec.split("...") as [string, string];
  const status = new Map<string, string>();
  let bumped: boolean;
  try {
    const start = git(root, ["merge-base", base, head]).trim();
    const range = head === "HEAD" ? [start] : [start, head];
    for (const line of git(root, ["diff", "--name-status", ...range])
      .split("\n")
      .filter(Boolean)) {
      status.set(line.split("\t").at(-1) as string, line[0] as string);
    }
    if (head === "HEAD") {
      for (const p of git(root, ["ls-files", "--others", "--exclude-standard"]).split("\n").filter(Boolean)) status.set(p, "A");
    }
    bumped = versionAt(root, start) !== versionAt(root, head === "HEAD" ? null : head);
  } catch (error) {
    return [{ rule: "diff-unreadable", path: spec, found: error instanceof Error ? error.message : String(error) }];
  }
  const paths = [...status.keys()];
  const found: Failure[] = [];
  const reasoned = status.has("PRODUCT.md") || status.has("HISTORY.md");
  if (paths.some((p) => p.startsWith("src/")) && !reasoned) found.push({ rule: "src-without-reason", path: spec });
  if (!status.has("HISTORY.md")) {
    for (const p of paths.filter((p) => status.get(p) === "A" && NEEDS_HISTORY.some((dir) => p.startsWith(dir)))) {
      found.push({ rule: "new-file-without-history", path: p });
    }
  }
  const others = paths.filter((p) => p !== "package.json" && p !== "bun.lock");
  if (bumped && others.length > 0 && others.every((p) => DOCS.test(p) || TESTS.test(p))) found.push({ rule: "docs-only-bump", path: spec });
  return found;
}

export function failures(root: string, argv: string[]): { paths: string[]; found: Failure[] } {
  const specs = argv.flatMap((arg, i) => (arg === "--diff" && argv[i + 1] ? [argv[i + 1] as string] : []));
  const named = argv.filter((arg, i) => arg !== "--diff" && argv[i - 1] !== "--diff");
  const pkg = JSON.parse(read(root, "package.json")) as { name: string; version?: string };
  const paths = tracked(root);
  const budgets = Bun.TOML.parse(read(root, "budgets.toml")) as { repo: { max_file_bytes: number } };
  const found: Failure[] = pkg.version ? [] : [{ rule: "version-missing", path: "package.json" }];
  for (const p of (named.length > 0 ? named : paths).filter((p) => p.endsWith(".toml") && p !== "bun.lock")) {
    for (const { line, comment } of tomlComments(read(root, p))) {
      if (!ALLOWED_COMMENT.test(comment)) found.push({ rule: "toml-comments", path: `${p}:${line}`, found: comment.slice(0, 60) });
    }
  }
  found.push(...layoutFailures(paths), ...configFailures(paths), ...dataFailures(root, paths, budgets.repo.max_file_bytes));
  found.push(...backupFailures(paths), ...shimFailures(root), ...placeholderFailures(root, paths, pkg.name));
  for (const spec of specs) found.push(...diffFailures(root, spec));
  return { paths, found };
}

if (import.meta.main) {
  const { paths, found } = failures(process.cwd(), process.argv.slice(2));
  if (found.length > 0) {
    console.error(`check failed:\n${found.map((f) => `- ${shown(f)}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`check passed: ${paths.length} files`);
}
