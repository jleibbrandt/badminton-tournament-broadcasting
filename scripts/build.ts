// Compiles the server, both pages and the flags into one executable in dist/.
// Usage: bun scripts/build.ts [bun-windows-x64 | bun-darwin-arm64 | bun-linux-x64]
import { $ } from "bun";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const target = process.argv[2];
const windows = target ? target.includes("windows") : process.platform === "win32";
const outfile = join(root, "dist", windows ? "BadmintonScoreboard.exe" : "BadmintonScoreboard");

const flags = [
  "--compile",
  // --production also switches React to its production JSX runtime; without
  // it the pages compile against the development runtime and fail to render.
  "--production",
  ...(target ? [`--target=${target}`] : []),
  // Bun can only embed the icon when the build itself runs on Windows.
  ...(windows && process.platform === "win32" ? [`--windows-icon=${join(root, "assets/icon.ico")}`] : []),
];

await $`bun ${join(root, "scripts/gen-flags.ts")}`;
await $`bun build ${flags} ${join(root, "src/server/main.ts")} --outfile ${outfile}`;
console.log(`\nBuilt ${outfile}`);
