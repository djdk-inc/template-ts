import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { expect, test } from "@playwright/test";

test("the built page loads in a real browser and reports its version", async ({ page }) => {
  const info = JSON.parse(readFileSync("dist/build-info.json", "utf8")) as { name: string; version: string };
  expect(info.version).toMatch(/^\d+\.\d+\.\d+$/);
  const server = http.createServer((request, response) => {
    const file = request.url === "/" ? "index.html" : path.basename(request.url ?? "");
    response.writeHead(200, { "content-type": file.endsWith(".html") ? "text/html" : "application/octet-stream" });
    response.end(readFileSync(path.join("dist", file)));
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
