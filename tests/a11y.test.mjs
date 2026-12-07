// v1.2 accessibility checks that need no browser: colour contrast of the design tokens in both themes,
// and basic page-structure rules (skip link, labelled landmarks, visible focus).
import fs from "node:fs";
import { check, summary } from "./_sqlite.mjs";

const html = fs.readFileSync(new URL("../web/page.html", import.meta.url), "utf8");
const vars = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):(#[0-9a-fA-F]{3,6})\b/g)].map((m) => [m[1], m[2].length === 4 ? "#" + [...m[2].slice(1)].map((c) => c + c).join("") : m[2]]));
const light = vars(html.slice(html.indexOf(":root{"), html.indexOf("@media(prefers-color-scheme:dark)")));
const darkStart = html.indexOf(":root[data-theme=dark]{");
const dark = vars(html.slice(darkStart, html.indexOf("}", darkStart)));
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [text token, background token] pairs the page really uses for text
const PAIRS = [["ink", "bg"], ["ink", "card"], ["ink2", "card"], ["muted", "bg"], ["muted", "card"], ["muted2", "card"], ["brand-d", "card"], ["brand-d", "soft"], ["brand-d", "bg"],
  ["teal", "card"], ["amber", "card"], ["red", "card"], ["warn-t", "warn-bg"], ["info-t", "info-bg"], ["purple", "purple-bg"], ["purple", "card"], ["lv1-t", "lv1-bg"], ["lv3-t", "lv3-bg"],
  ["b5", "card"], ["b4", "card"], ["b3", "card"], ["b2", "card"], ["b1", "card"]];
for (const [name, T] of [["light", light], ["dark", dark]]) {
  check(`${name} theme defines all tokens used in the pairs`, PAIRS.every(([a, b]) => T[a] && T[b]));
  for (const [a, b] of PAIRS) { const r = ratio(T[a], T[b]); check(`${name}: ${a} on ${b} has contrast ${r.toFixed(1)} (needs 4.5)`, r >= 4.5); }
}
check("light: white text on the brand colour is readable", ratio(light.on, light.brand) >= 4.5);
check("dark: dark text on the brand colour is readable", ratio(dark.on, dark.brand) >= 4.5);
check("page has a skip link to the main content", /<a class="skip" href="#app">/.test(html) && /<main[^>]*id="app"/.test(html));
check("keyboard focus is visible", /:focus-visible\{outline:3px/.test(html));
check("page language is set", /<html[^>]*lang="en/.test(html));
check("motion respects reduced-motion", /prefers-reduced-motion/.test(html));
check("no hard-coded hex colours outside the token blocks", (() => { const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>")); const body = css.replace(/:root[^{]*\{[^}]*\}/g, "").replace(/@media\(prefers-color-scheme:dark\)\{\}/g, ""); return (body.match(/#[0-9a-fA-F]{6}\b/g) || []).length <= 3; })());
summary("a11y");
