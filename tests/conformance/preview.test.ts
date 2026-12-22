import { expect, test } from "bun:test";
import { alias, credentials, type Deps, NotConfigured, preview } from "../../scripts/preview";

const CREDS = { token: "t", account: "a", email: ["owner", "example.org"].join("@") };
const CONFIG = { project: "demo", secretProject: "p" };

function cloudflare(options: { locked: boolean; accessFails?: boolean }) {
  const calls: string[] = [];
  const bodies: Record<string, unknown> = {};
  const deps: Deps = {
    api: "https://api.invalid",
    fetch: async (url, init) => {
      const route = `${init?.method ?? "GET"} ${url.replace("https://api.invalid/accounts/a", "")}`;
      calls.push(route);
      if (init?.body) bodies[route] = JSON.parse(String(init.body));
      if (url.startsWith("https://x.demo")) {
        return options.locked
          ? new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/login" } })
          : new Response("open", { status: 200 });
      }
      if (route === "GET /pages/projects/demo") return Response.json({}, { status: 404 });
      if (route === "POST /pages/projects") return Response.json({ success: true, result: { subdomain: "demo.pages.dev" } });
      if (route === "POST /access/apps" && options.accessFails) return Response.json({ success: false, errors: [] }, { status: 403 });
      if (route === "GET /pages/projects/demo/deployments") {
        return Response.json({ success: true, result: [{ id: "d1", url: "https://x.demo.pages.dev" }] });
      }
      return Response.json({ success: true, result: [] });
    },
    deploy: async () => {
      calls.push("deploy");
      return "https://x.demo.pages.dev";
    }
  };
  return { deps, calls, bodies };
}

test("Access is in place for every preview host before anything is deployed", async () => {
  const { deps, calls, bodies } = cloudflare({ locked: true });
  expect(await preview(deps, CREDS, CONFIG, "work/x")).toBe("https://x.demo.pages.dev");
  expect(calls.indexOf("POST /access/apps")).toBeGreaterThan(-1);
  expect(calls.indexOf("POST /access/apps")).toBeLessThan(calls.indexOf("deploy"));
  const app = bodies["POST /access/apps"] as { destinations: { uri: string }[]; policies: { include: unknown[] }[] };
  expect(app.destinations.map((d) => d.uri)).toEqual(["demo.pages.dev", "*.demo.pages.dev"]);
  expect(app.policies[0]?.include).toEqual([{ email: { email: CREDS.email } }]);
  expect(calls).toContain("POST /access/identity_providers");
});

test("a failed Access setup deploys nothing", async () => {
  const { deps, calls } = cloudflare({ locked: true, accessFails: true });
  await expect(preview(deps, CREDS, CONFIG, "work/x")).rejects.toThrow();
  expect(calls).not.toContain("deploy");
});

test("a preview that answers without Access is removed", async () => {
  const { deps, calls } = cloudflare({ locked: false });
  await expect(preview(deps, CREDS, CONFIG, "work/x")).rejects.toThrow();
  expect(calls).toContain("DELETE /pages/projects/demo/deployments/d1?force=true");
});

test("missing credentials are reported as not configured", () => {
  expect(() => credentials(CONFIG, {}, () => null)).toThrow(NotConfigured);
  expect(credentials(CONFIG, { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "a", PREVIEW_ACCESS_EMAIL: "e" }, () => null)).toEqual({
    token: "t",
    account: "a",
    email: "e"
  });
});

test("a branch gets its own host, the trunk the project's", () => {
  expect(alias("demo.pages.dev", "claude/Big_Change")).toBe("https://claude-big-change.demo.pages.dev");
  expect(alias("demo.pages.dev", "main")).toBe("https://demo.pages.dev");
});
