import { existsSync } from "node:fs";
import path from "node:path";

export type Config = { project: string; secretProject: string };
export type Credentials = { token: string; account: string; email: string };
export type Deps = {
  api: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  deploy: (subdomain: string, branch: string) => Promise<string>;
};

const SECRETS: Record<keyof Credentials, [env: string, secret: string]> = {
  token: ["CLOUDFLARE_API_TOKEN", "cloudflare-api-token"],
  account: ["CLOUDFLARE_ACCOUNT_ID", "cloudflare-account-id"],
  email: ["PREVIEW_ACCESS_EMAIL", "cloudflare-access-email"]
};
const TRUNK = "main";

export class NotConfigured extends Error {}

function secret(name: string, project: string): string | null {
  if (Bun.which("gcloud") === null) return null;
  const r = Bun.spawnSync(["gcloud", "secrets", "versions", "access", "latest", `--secret=${name}`, `--project=${project}`], {
    stdout: "pipe",
    stderr: "ignore",
    timeout: 30_000
  });
  return r.exitCode === 0 ? r.stdout.toString().trim() : null;
}

export function credentials(config: Config, env: Record<string, string | undefined> = process.env, read = secret): Credentials {
  const found = {} as Credentials;
  const missing: string[] = [];
  for (const [key, [variable, name]] of Object.entries(SECRETS) as [keyof Credentials, [string, string]][]) {
    const value = env[variable] || read(name, config.secretProject);
    if (value) found[key] = value;
    else missing.push(name);
  }
  if (missing.length > 0) throw new NotConfigured(`no ${missing.join(", ")} in Secret Manager project ${config.secretProject} or the environment`);
  return found;
}

async function call<T>(deps: Deps, creds: Credentials, method: string, route: string, body?: unknown): Promise<{ status: number; result: T }> {
  const response = await deps.fetch(`${deps.api}/accounts/${creds.account}${route}`, {
    method,
    headers: { authorization: `Bearer ${creds.token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = (await response.json().catch(() => ({}))) as { success?: boolean; result?: T; errors?: { message: string }[] };
  if (response.status === 404 && method === "GET") return { status: 404, result: null as T };
  if (!response.ok || payload.success === false) {
    throw new Error(`Cloudflare ${method} ${route}: ${response.status} ${payload.errors?.map((e) => e.message).join("; ") ?? ""}`);
  }
  return { status: response.status, result: payload.result as T };
}

async function subdomainOf(deps: Deps, creds: Credentials, project: string): Promise<string> {
  const found = await call<{ subdomain: string }>(deps, creds, "GET", `/pages/projects/${project}`);
  if (found.status !== 404) return found.result.subdomain;
  const made = await call<{ subdomain: string }>(deps, creds, "POST", "/pages/projects", { name: project, production_branch: TRUNK });
  return made.result.subdomain;
}

type App = { domain?: string; destinations?: { uri?: string }[] };

function covers(app: App, host: string): boolean {
  return app.domain === host || (app.destinations ?? []).some((d) => d.uri === host);
}

export async function ensureAccess(deps: Deps, creds: Credentials, project: string, subdomain: string): Promise<void> {
  const providers = await call<{ type: string }[]>(deps, creds, "GET", "/access/identity_providers");
  if (!providers.result?.some((p) => p.type === "onetimepin")) {
    await call(deps, creds, "POST", "/access/identity_providers", { name: "One-time PIN login", type: "onetimepin", config: {} });
  }
  const hosts = [subdomain, `*.${subdomain}`];
  const apps = await call<App[]>(deps, creds, "GET", "/access/apps");
  const uncovered = hosts.filter((host) => !apps.result?.some((app) => covers(app, host)));
  if (uncovered.length === 0) return;
  await call(deps, creds, "POST", "/access/apps", {
    type: "self_hosted",
    name: `${project} previews`,
    domain: uncovered[0],
    destinations: uncovered.map((uri) => ({ type: "public", uri })),
    session_duration: "24h",
    policies: [{ name: "owner", decision: "allow", include: [{ email: { email: creds.email } }] }]
  });
}

export async function locked(deps: Deps, url: string): Promise<boolean> {
  const response = await deps.fetch(url, { redirect: "manual" });
  const location = response.headers.get("location");
  return response.status >= 300 && response.status < 400 && location !== null && new URL(location, url).hostname.endsWith(".cloudflareaccess.com");
}

export async function preview(deps: Deps, creds: Credentials, config: Config, branch: string): Promise<string> {
  const subdomain = await subdomainOf(deps, creds, config.project);
  await ensureAccess(deps, creds, config.project, subdomain);
  const url = await deps.deploy(subdomain, branch);
  if (!(await locked(deps, url))) {
    const list = await call<{ id: string; url: string }[]>(deps, creds, "GET", `/pages/projects/${config.project}/deployments`);
    for (const deployment of list.result?.filter((d) => url.startsWith(d.url) || d.url === url) ?? []) {
      await call(deps, creds, "DELETE", `/pages/projects/${config.project}/deployments/${deployment.id}?force=true`);
    }
    throw new Error(`${url} answered without Cloudflare Access; the deployment was removed`);
  }
  return url;
}

export function alias(subdomain: string, branch: string): string {
  if (branch === TRUNK) return `https://${subdomain}`;
  const label = branch
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "-")
    .slice(0, 28)
    .replace(/^-+|-+$/g, "");
  return `https://${label}.${subdomain}`;
}

function wrangler(root: string, creds: Credentials, project: string): Deps["deploy"] {
  return async (subdomain, branch) => {
    const r = Bun.spawnSync(
      ["bunx", "--no-install", "wrangler", "pages", "deploy", "dist", `--project-name=${project}`, `--branch=${branch}`, "--commit-dirty=true"],
      { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, CLOUDFLARE_API_TOKEN: creds.token, CLOUDFLARE_ACCOUNT_ID: creds.account } }
    );
    const output = `${r.stdout.toString()}${r.stderr.toString()}`;
    if (r.exitCode !== 0) throw new Error(`wrangler pages deploy failed:\n${output.trim().split("\n").slice(-10).join("\n")}`);
    const urls = output.match(new RegExp(`https://[a-z0-9-]+\\.${subdomain.replace(/\./g, "\\.")}`, "g")) ?? [];
    return urls.at(-1) ?? alias(subdomain, branch);
  };
}

async function main(argv: string[]): Promise<number> {
  const root = path.resolve(import.meta.dir, "..");
  const pkg = (await Bun.file(path.join(root, "package.json")).json()) as { name: string; preview?: Partial<Config> };
  const config = { project: pkg.preview?.project ?? pkg.name, secretProject: pkg.preview?.secretProject ?? "" };
  const optional = argv.includes("--after-gate");
  try {
    const creds = credentials(config);
    const branch = Bun.spawnSync(["git", "branch", "--show-current"], { cwd: root, stdout: "pipe" }).stdout.toString().trim();
    if (!branch) throw new NotConfigured("detached HEAD has no preview branch");
    if (!existsSync(path.join(root, "dist", "index.html"))) throw new Error("dist/index.html is missing; run bun run build");
    const deps: Deps = { api: "https://api.cloudflare.com/client/v4", fetch, deploy: wrangler(root, creds, config.project) };
    console.log(`preview: ${await preview(deps, creds, config, branch)}`);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`${error instanceof NotConfigured ? "SKIP" : "FAIL"}  preview      ${message}`);
    return optional ? 0 : 1;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
