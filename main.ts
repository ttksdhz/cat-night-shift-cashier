// cat-night-shift-cashier — entry point.
// Renders the square PNG with the dependency-free generator in generate.js
// and writes it to ${MAKEFUN_OUTPUT_DIR || "/output"}/entry.png.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import generator from "./generate.js";

const { render } = generator as { render: () => Buffer };

// Anchor for any future relative assets: resolved from this module's URL,
// never from the process working directory.
export const moduleDir = fileURLToPath(new URL(".", import.meta.url));

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const png = render();

const MAX_BYTES = 1024 * 1024; // 1 MiB
if (png.length > MAX_BYTES) {
  throw new Error(`entry.png is ${png.length} bytes, over the 1 MiB limit`);
}

// Sanity-check the PNG signature and IHDR dimensions (1024x1024).
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
if (!signature.every((byte, i) => png[i] === byte)) {
  throw new Error("generated output is not a PNG");
}
const width = png.readUInt32BE(16);
const height = png.readUInt32BE(20);
if (width !== 1024 || height !== 1024) {
  throw new Error(`entry.png is ${width}x${height}, expected 1024x1024`);
}

mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, "entry.png");
writeFileSync(outPath, png);
console.log(`wrote ${outPath} (${png.length} bytes)`);
