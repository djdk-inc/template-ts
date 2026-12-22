import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

const pkg = await Bun.file("package.json").json();

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
if (existsSync("public")) cpSync("public", "dist", { recursive: true });
if (existsSync("src/ts/index.html")) {
  await Bun.build({ entrypoints: ["src/ts/index.html"], outdir: "dist", minify: true, target: "browser", throw: true });
}
writeFileSync("dist/build-info.json", `${JSON.stringify({ name: pkg.name, version: pkg.version }, null, 2)}\n`);
console.log(`built ${pkg.name} ${pkg.version} -> dist/`);
