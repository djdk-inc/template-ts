import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { arch, homedir, platform, tmpdir } from "node:os";
import path from "node:path";
import manifest from "../tools/binaries.toml";

type Spec = { version: string; base: string; checksums: string; assets: Record<string, string>; dir?: "user" };

const USER_BIN = path.join(homedir(), ".local", "bin");
const REPO_BIN = path.resolve(import.meta.dir, "..", "node_modules", ".bin");

function binDir(spec: Spec): string {
  return spec.dir === "user" ? USER_BIN : REPO_BIN;
}

function platformKey(): string {
  const machine = arch() === "x64" ? "x86_64" : arch() === "arm64" && platform() === "linux" ? "aarch64" : arch();
  return `${platform()}-${machine}`;
}

function installedVersion(file: string): string {
  const result = Bun.spawnSync([file, "--version"], { stdout: "pipe", stderr: "pipe" });
  return `${result.stdout.toString()}${result.stderr.toString()}`;
}

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

function expectedSha256(checksums: string, asset: string): string {
  for (const line of checksums.split("\n")) {
    const [sum = "", file = ""] = line.trim().split(/\s+/);
    if (file.replace(/^\*/, "") === asset) return sum;
  }
  throw new Error(`${asset} is not listed in its checksums file`);
}

async function install(name: string, spec: Spec): Promise<string> {
  const key = platformKey();
  const template = spec.assets[key];
  if (!template) throw new Error(`${name} has no release asset for ${key} in tools/binaries.toml`);
  const bin = binDir(spec);
  const base = spec.base.replaceAll("{version}", spec.version);
  const asset = template.replaceAll("{version}", spec.version);
  const archive = await download(`${base}/${asset}`);
  const checksums = new TextDecoder().decode(await download(`${base}/${spec.checksums.replaceAll("{version}", spec.version)}`));
  const actual = new Bun.CryptoHasher("sha256").update(archive).digest("hex");
  if (actual !== expectedSha256(checksums, asset)) throw new Error(`${asset} failed its sha256 check`);
  const work = mkdtempSync(path.join(tmpdir(), `${name}-`));
  try {
    const file = path.join(work, asset);
    await Bun.write(file, archive);
    const untar = Bun.spawnSync(["tar", "-xzf", file, "-C", work, name], { stdout: "pipe", stderr: "pipe" });
    if (untar.exitCode !== 0) throw new Error(`${asset} holds no ${name} binary`);
    mkdirSync(bin, { recursive: true });
    const target = path.join(bin, name);
    copyFileSync(path.join(work, name), target);
    chmodSync(target, 0o755);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return `${name} ${spec.version}: installed into ${bin}`;
}

export async function installBinaries(): Promise<string[]> {
  const lines: string[] = [];
  for (const [name, spec] of Object.entries(manifest as Record<string, Spec>)) {
    const file = path.join(binDir(spec), name);
    const present = existsSync(file) && installedVersion(file).includes(spec.version);
    lines.push(present ? `${name} ${spec.version}: present` : await install(name, spec));
  }
  return lines;
}
