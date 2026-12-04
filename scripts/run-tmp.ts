import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const staleAfterMs = 3_600_000;
let current: string | null = null;

function sweepStale(base: string, keep: string): void {
  for (const entry of readdirSync(base)) {
    const candidate = path.join(base, entry);
    if (candidate === keep) continue;
    try {
      if (Date.now() - statSync(candidate).mtimeMs > staleAfterMs) {
        rmSync(candidate, { recursive: true, force: true });
      }
    } catch {
      continue;
    }
  }
}

export function createRunTmp(): string {
  if (current !== null) return current;
  const base = path.join(root, "work", "test-tmp");
  const dir = path.join(base, `${process.pid}-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true });
  sweepStale(base, dir);
  current = dir;
  process.env.TMPDIR = dir;
  return dir;
}

export function removeRunTmp(): void {
  if (current === null) return;
  rmSync(current, { recursive: true, force: true });
  current = null;
}
