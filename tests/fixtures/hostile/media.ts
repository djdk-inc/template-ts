import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const LISTING = ["present.gif", "flaky.gif", "dead.gif", "zero.gif", "absent.gif"];

export interface HostileMedia {
  baseUrl: string;
  mediaDir: string;
  hits: (name: string) => number;
  close: () => Promise<void>;
}

function hugeText(): string {
  const line = "the quick brown fox jumps over the lazy dog 0123456789 ".repeat(20);
  const parts: string[] = [];
  for (let i = 0; i < 400; i += 1) {
    parts.push(`paragraph ${i}: ${line}`);
  }
  parts.push("END-OF-HUGE-TEXT-MARKER");
  return parts.join("\n");
}

function retryPage(src: string, max: number): string {
  return `<!doctype html>
<html><head><title>retry</title></head><body>
<img id="target" alt="target">
<script>
  const img = document.getElementById("target");
  let tries = 0;
  function attempt() {
    tries += 1;
    img.src = "${src}?try=" + tries;
  }
  img.addEventListener("error", () => {
    if (tries < ${max}) attempt();
  });
  attempt();
</script>
</body></html>`;
}

const GALLERY_PAGE = `<!doctype html>
<html><head><title>hostile gallery</title></head><body>
<div id="gallery"></div>
<div id="text-box" style="height: 120px; overflow: hidden"></div>
<script>
  async function load() {
    const names = await (await fetch("/listing.json")).json();
    const gallery = document.getElementById("gallery");
    for (const name of names) {
      const img = document.createElement("img");
      img.dataset.name = name;
      img.alt = name;
      img.src = "/media/" + name;
      gallery.appendChild(img);
    }
    const text = await (await fetch("/media/huge.txt")).text();
    document.getElementById("text-box").textContent = text;
  }
  load();
</script>
</body></html>`;

function send(res: http.ServerResponse, status: number, body: string | Buffer, contentType: string): void {
  res.writeHead(status, { "content-type": contentType, "content-length": Buffer.byteLength(body) });
  res.end(body);
}

export async function startHostileMedia(): Promise<HostileMedia> {
  const stagingRoot = process.env.TMPDIR ?? path.join(process.cwd(), "work", "test-tmp", "unstaged");
  const mediaDir = path.join(stagingRoot, "hostile-media");
  mkdirSync(mediaDir, { recursive: true });
  writeFileSync(path.join(mediaDir, "present.gif"), GIF);
  writeFileSync(path.join(mediaDir, "flaky.gif"), GIF);
  writeFileSync(path.join(mediaDir, "zero.gif"), "");
  writeFileSync(path.join(mediaDir, "huge.txt"), hugeText());
  const counts = new Map<string, number>();
  const bump = (name: string): number => {
    const next = (counts.get(name) ?? 0) + 1;
    counts.set(name, next);
    return next;
  };
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === "/listing.json") {
      send(res, 200, JSON.stringify(LISTING), "application/json");
      return;
    }
    if (pathname === "/flaky-page") {
      send(res, 200, retryPage("/media/flaky.gif", 5), "text/html");
      return;
    }
    if (pathname === "/dead-page") {
      send(res, 200, retryPage("/media/dead.gif", 3), "text/html");
      return;
    }
    if (pathname === "/gallery") {
      send(res, 200, GALLERY_PAGE, "text/html");
      return;
    }
    if (pathname.startsWith("/media/")) {
      const name = pathname.slice("/media/".length);
      if (name.length === 0 || name.includes("/") || name === "..") {
        send(res, 404, "absent", "text/plain");
        return;
      }
      const hits = bump(name);
      if (name === "dead.gif") {
        send(res, 500, "dead", "text/plain");
        return;
      }
      if (name === "flaky.gif" && hits <= 2) {
        send(res, 500, "flaky", "text/plain");
        return;
      }
      const file = path.join(mediaDir, name);
      if (!existsSync(file)) {
        send(res, 404, "absent", "text/plain");
        return;
      }
      const data = readFileSync(file);
      send(res, 200, data, name.endsWith(".txt") ? "text/plain" : "image/gif");
      return;
    }
    send(res, 404, "unknown", "text/plain");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    mediaDir,
    hits: (name) => counts.get(name) ?? 0,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
