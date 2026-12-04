import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import path from "node:path";
import { startHostileMedia, type HostileMedia } from "../fixtures/hostile/media";

let media: HostileMedia;

test.beforeAll(async () => {
  media = await startHostileMedia();
});

test.afterAll(async () => {
  await media.close();
});

test("fixtures stage inside this run's own temp root", () => {
  const tmp = process.env.TMPDIR;
  expect(tmp).toBeDefined();
  expect(media.mediaDir.startsWith(tmp ?? "")).toBe(true);
  expect(media.mediaDir).toContain(`${path.sep}test-tmp${path.sep}`);
});

test("media that errors twice then serves loads once the client retries", async ({ page }) => {
  await page.goto(`${media.baseUrl}/flaky-page`);
  const img = page.locator("#target");
  await expect
    .poll(async () => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  expect(media.hits("flaky.gif")).toBe(3);
});

test("media that errors forever stays broken after the retry budget", async ({ page }) => {
  await page.goto(`${media.baseUrl}/dead-page`);
  await expect.poll(() => media.hits("dead.gif")).toBe(3);
  const width = await page
    .locator("#target")
    .evaluate((el: HTMLImageElement) => el.naturalWidth);
  expect(width).toBe(0);
});

test("a listed-but-absent file and a zero-byte file fail in the browser", async ({ page }) => {
  expect(existsSync(path.join(media.mediaDir, "absent.gif"))).toBe(false);
  await page.goto(`${media.baseUrl}/gallery`);
  const width = async (name: string): Promise<number> =>
    page.locator(`img[data-name="${name}"]`).evaluate((el: HTMLImageElement) => el.naturalWidth);
  await expect.poll(async () => width("present.gif")).toBeGreaterThan(0);
  expect(await width("absent.gif")).toBe(0);
  expect(await width("zero.gif")).toBe(0);
});

test("extreme-length text arrives whole and overflows its clamped box", async ({ page }) => {
  await page.goto(`${media.baseUrl}/gallery`);
  const box = page.locator("#text-box");
  const metrics = async (): Promise<{ scroll: number; client: number; tail: boolean }> =>
    box.evaluate((el) => ({
      scroll: el.scrollHeight,
      client: el.clientHeight,
      tail: (el.textContent ?? "").includes("END-OF-HUGE-TEXT-MARKER"),
    }));
  await expect.poll(async () => (await metrics()).tail).toBe(true);
  const final = await metrics();
  expect(final.scroll).toBeGreaterThan(final.client);
});
