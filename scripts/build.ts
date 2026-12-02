import { mkdirSync, writeFileSync } from "node:fs";

const pkg = await Bun.file("package.json").json();

mkdirSync("dist", { recursive: true });
writeFileSync(
  "dist/build-info.json",
  `${JSON.stringify({ name: pkg.name, version: pkg.version }, null, 2)}\n`
);

console.log(`built ${pkg.name} ${pkg.version} -> dist/build-info.json`);
