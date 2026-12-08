export const DEVELOPMENT = "git+https://github.com/djdk-inc/development@d88cad5439e9b4c9ddce012b844e715492d903b6";
const OPT_IN = "TEMPLATE_DEV_TOOLS";
const TOOLS = ["autonomy", "land"];
const EVENTS = ["stop", "ask"];
const USAGE = "usage: bun scripts/hooks/dev-tools.ts install | hook stop | hook ask";

function skip(message: string): number {
  console.log(`dev tools skipped: ${message}`);
  return 0;
}

function install(): number {
  if (TOOLS.every((tool) => Bun.which(tool) !== null)) return 0;
  if (process.env[OPT_IN] !== "1") return skip(`autonomy and land are the owner's optional toolchain; set ${OPT_IN}=1 to install them`);
  const uv = Bun.which("uv");
  if (uv === null) return skip("uv is not on PATH, so autonomy and land were not installed");
  const result = Bun.spawnSync([uv, "tool", "install", "--quiet", DEVELOPMENT], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode === 0) return 0;
  const reason = result.stderr.toString().trim().split("\n").at(-1) || "no output";
  return skip(`installing ${DEVELOPMENT} failed (${reason})`);
}

function hook(event: string): number {
  const autonomy = Bun.which("autonomy");
  if (autonomy === null) return skip(`autonomy is not installed, so \`autonomy hook ${event}\` did not run`);
  return Bun.spawnSync([autonomy, "hook", event], { stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exitCode;
}

function main(args: string[]): number {
  if (args.length === 1 && args[0] === "install") return install();
  if (args.length === 2 && args[0] === "hook" && EVENTS.includes(args[1] as string)) return hook(args[1] as string);
  console.error(USAGE);
  return 2;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
