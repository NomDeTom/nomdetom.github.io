#!/usr/bin/env node
/**
 * Copies each page's visible keywords into index.html, where the app's search
 * reads them. Edit the "Keywords:" line in the page's footer, never the copy.
 *
 * Usage: node scripts/copy-keywords.mjs [--check]
 * With --check nothing is written, and it fails if the copy is out of date.
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";

const KEYWORDS_RE = /<p class="keywords"[^>]*>\s*Keywords:\s*([^<]*?)\s*<\/p>/;
const COPY_RE = /(<script type="application\/json" id="tool-keywords">)[\s\S]*?(\s*<\/script>)/;

const index = readFileSync("index.html", "utf8");
if (!COPY_RE.test(index)) throw new Error("index.html has no tool-keywords block");

const linked = new Set(
  Array.from(index.matchAll(/href="([\w-]+\.html)"/g), (match) => match[1]),
);
const lines = [];
for (const file of readdirSync(".").filter((name) => linked.has(name)).sort()) {
  const found = readFileSync(file, "utf8").match(KEYWORDS_RE);
  if (found) lines.push(`        "${file}": ${JSON.stringify(found[1].replace(/\s+/g, " "))}`);
  else if (file !== "app.html") console.warn(`${file} has no keywords`);
}
const updated = index.replace(
  COPY_RE,
  (_match, open, close) => `${open}\n      {\n${lines.join(",\n")}\n      }${close}`,
);

if (updated === index) {
  console.log("Keywords are up to date.");
} else if (process.argv.includes("--check")) {
  console.error("index.html is out of date: run node scripts/copy-keywords.mjs");
  process.exitCode = 1;
} else {
  writeFileSync("index.html", updated);
  console.log(`Copied keywords for ${lines.length} pages.`);
}
