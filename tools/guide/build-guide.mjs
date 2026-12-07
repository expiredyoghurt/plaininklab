// Builds docs/Plain-Ink-Lab-Guide.pdf from docs/guide/guide.src.html (+ the screenshots in docs/guide/shots).
// The contents page numbers are found by rendering twice. Needs Playwright (see tools/guide/README.md) and pdftotext (poppler).
//   node tools/guide/build-guide.mjs
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs");
const SRC = path.join(DOCS, "guide/guide.src.html");
const OUT = path.join(DOCS, "Plain-Ink-Lab-Guide.pdf");
const TMP = path.join(DOCS, "guide/_build.html");

const src = fs.readFileSync(SRC, "utf8");
// every <section class="part pN"> and every <h2 class="sec" id="..."> goes in the contents
const parts = { p1: "Part 1: Pupils and parents", p2: "Part 2: Teachers", p3: "Part 3: Admins" };
const entries = []; // {part, id, title}
let cur = null;
for (const m of src.matchAll(/<section class="part (p\d)">|<h2 class="sec" id="([^"]+)">([\s\S]*?)<\/h2>/g)) {
  if (m[1]) { cur = m[1]; entries.push({ part: cur, id: null, title: parts[cur] }); }
  else entries.push({ part: cur, id: m[2], title: m[3].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&") });
}
const tocHtml = (pages) => entries.map((e) => e.id
  ? `<div class="toc-item"><span>${e.title.replace(/&/g, "&amp;")}</span><span class="dots"></span><span>${pages[e.id] || ""}</span></div>`
  : `<div class="toc-part"><span>${e.title}</span><span>${pages[e.part] || ""}</span></div>`).join("\n");

const browser = await chromium.launch();
async function render(pages) {
  fs.writeFileSync(TMP, src.replace("<!--TOC-->", tocHtml(pages)));
  const page = await browser.newPage();
  await page.goto("file://" + TMP, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: OUT, format: "A4", printBackground: true, preferCSSPageSize: true });
  await page.close();
}
// find the page each heading lands on by reading the text of every page
function findPages() {
  const n = Number(execFileSync("pdfinfo", [OUT]).toString().match(/Pages:\s+(\d+)/)[1]);
  const text = [];
  for (let i = 1; i <= n; i++) text.push(execFileSync("pdftotext", ["-f", String(i), "-l", String(i), "-layout", OUT, "-"]).toString());
  const pages = {};
  const norm = (s) => s.replace(/\s+/g, " ").trim();
  for (const e of entries) {
    for (let i = 2; i < n; i++) { // skip the cover and the contents page
      const hit = e.id ? text[i].split("\n").some((l) => norm(l) === norm(e.title)) : new RegExp("^\\s*" + e.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$", "m").test(text[i]);
      if (hit) { pages[e.id || e.part] = i + 1; break; }
    }
  }
  return { pages, n };
}
await render({});
let { pages, n } = findPages();
await render(pages);
({ pages, n } = findPages());
const missing = entries.filter((e) => !pages[e.id || e.part]);
await browser.close();
fs.rmSync(TMP, { force: true });
console.log(`built ${OUT} (${n} pages)`);
if (missing.length) console.log("WARNING: not found in the PDF:", missing.map((e) => e.title).join(" | "));
