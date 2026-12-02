import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";

test("placeholder end-to-end: the built project reports its name and version", async () => {
  const info = JSON.parse(readFileSync("dist/build-info.json", "utf8")) as {
    name: string;
    version: string;
  };
  expect(info.name).toBe("template");
  expect(info.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(existsSync("src/ts/main.ts")).toBe(true);
});

test("a real browser loads a page from a local server", async ({ page }) => {
  const server = http.createServer((_, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<title>ready</title><h1>ready</h1>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${port}/`);
    await expect(page.locator("h1")).toHaveText("ready");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
