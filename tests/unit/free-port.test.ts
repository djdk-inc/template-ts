import { expect, test } from "bun:test";
import { freePort } from "../support/free-port";

test("freePort hands out a port a test server can bind, never a fixed window", async () => {
  const port = freePort();
  const server = Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  try {
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe("ok");
  } finally {
    await server.stop(true);
  }
});
