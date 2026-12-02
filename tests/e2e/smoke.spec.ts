import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";

test("placeholder end-to-end: the built project reports its name and version", async () => {
  const info = JSON.parse(readFileSync("dist/build-info.json", "utf8")) as {
    name: string;
    version: string;
  };
  expect(info.name).toBe("template");
  expect(info.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(existsSync("src/ts/main.ts")).toBe(true);
});
