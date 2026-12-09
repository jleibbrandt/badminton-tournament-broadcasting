// Compiles the server, both pages and the flags into one executable in dist/.
// Usage: bun scripts/build.ts [bun-windows-x64 | bun-darwin-arm64 | bun-linux-x64]
import { $ } from "bun";
import { readFileSync, writeFileSync } from "node:fs";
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
  // Bun can only embed the icon and the program's details when the build itself runs on Windows.
  ...(windows && process.platform === "win32"
    ? [
        `--windows-icon=${join(root, "assets/icon.ico")}`,
        "--windows-hide-console",
        "--windows-title=Badminton Scoreboard",
        "--windows-description=Badminton Scoreboard",
        "--windows-publisher=Jonathan Leibbrandt",
      ]
    : []),
];

await $`bun ${join(root, "scripts/gen-flags.ts")}`;
await $`bun build ${flags} ${join(root, "src/server/main.ts")} --outfile ${outfile}`;
if (windows) hideConsole(outfile);
console.log(`\nBuilt ${outfile}`);

/** Marks a Windows program as a window app rather than a console app, so no
 *  Command Prompt opens with it. Bun's own flag for this only works when
 *  building on Windows; it is one field in the file's header either way. */
function hideConsole(path: string): void {
  const file = readFileSync(path);
  const pe = file.readUInt32LE(0x3c);
  if (file.toString("latin1", pe, pe + 4) !== "PE\0\0") throw new Error("Not a Windows program: " + path);
  // Subsystem sits 68 bytes into the optional header, which follows the 24-byte PE header.
  const subsystem = pe + 24 + 68;
  const CONSOLE = 3;
  const WINDOW = 2;
  if (file.readUInt16LE(subsystem) === CONSOLE) {
    file.writeUInt16LE(WINDOW, subsystem);
    writeFileSync(path, file);
  }
}
