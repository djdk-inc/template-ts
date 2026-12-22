import { type Recorder, run } from "./traces";

const TRACED_FRS = ["FR-1"];

export function projectName(): string {
  return "template";
}

export function hello(rec: Recorder): Promise<string> {
  return rec.read("project", "name", projectName);
}

export async function main(): Promise<void> {
  const { outcome } = await run("main", hello, { frs: TRACED_FRS });
  process.stdout.write(`${String(outcome.value)}\n`);
}

if (import.meta.main) {
  await main();
}
