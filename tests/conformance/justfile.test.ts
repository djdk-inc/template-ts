import { expect, test } from "bun:test";

const FRONT_DOOR = ["build", "gate", "release", "setup", "test"];

test("the justfile and the shared recipes give the front door", () => {
  const listed = Bun.spawnSync([".venv/bin/just", "--summary"], { stdout: "pipe", stderr: "pipe" });
  expect(listed.exitCode).toBe(0);
  expect(listed.stdout.toString().trim().split(/\s+/)).toEqual(expect.arrayContaining(FRONT_DOOR));
});
