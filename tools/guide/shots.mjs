// Takes every screenshot used in docs/guide: runs the REAL Worker + page against in-memory SQLite (same stand-ins the tests use)
// with the invented sample data in sample.mjs, and drives it with a real browser. Nothing here touches a real database or AI.
//
//   npm i --no-save playwright && npx playwright install chromium     (once; not needed to deploy the app)
//   node tools/guide/shots.mjs                                          (writes docs/guide/shots/*.png)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { makeEnv, sql, call, worker } from "../../tests/_sqlite.mjs";
import { makeGuideFetch, ESSAY, GRADE, OCR_PARAS, EXTERNAL_MARKING } from "./sample.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/guide/shots");
fs.mkdirSync(OUT, { recursive: true });

// ---------- the app, served on localhost ----------
const state = {};
globalThis.fetch = makeGuideFetch(state);
const env = makeEnv({ GEMINI_API_KEY: "key1", GROQ_API_KEY: "key1", admin_user: "teacher_admin", admin_password: "adminpass1" }, { signup_bonus: "4" });
const server = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const headers = { ...req.headers }; delete headers.host; delete headers["content-length"];
  const pending = [];
  const r = await worker.fetch(new Request("http://localhost:8787" + req.url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body }), env, { waitUntil: (p) => pending.push(p) });
  const out = {}; r.headers.forEach((v, k) => (out[k] = v));
  res.writeHead(r.status, out); res.end(Buffer.from(await r.arrayBuffer()));
  await Promise.all(pending);
});
await new Promise((r) => server.listen(8787, r));

// ---------- helpers ----------
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 520, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
const wait = (ms) => page.waitForTimeout(ms);
const text = () => page.evaluate(() => document.body.innerText);
async function waitText(re, ms = 60000) { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await text())) return; await wait(150); } throw new Error("timed out waiting for " + re); }
const click = (sel) => page.locator(sel).locator("visible=true").first().click();
async function shot(name, { width = 600, maxH = 1000, sel } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await wait(350);
  const file = path.join(OUT, name + ".png");
  if (sel) { await page.locator(sel).first().screenshot({ path: file }); console.log("shot", name); return; }
  const h = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width, height: Math.min(h, maxH) });
  await wait(150);
  await page.screenshot({ path: file });
  console.log("shot", name);
}
const ledger = (uid, delta, key) => sql(env).prepare("INSERT INTO credit_ledger (id,user_id,delta,reason,idempotency_key,created_at) VALUES (?,?,?,?,?,?)").run(key, uid, delta, "admin_adjust", key, Date.now());
const day = (y, m, d) => Date.UTC(y, m - 1, d, 4, 0, 0);

// handwriting sample pages: invented, ruled paper with blue "ink"
async function handwritingPages() {
  const p = await ctx.newPage();
  const mk = async (title, paras, file) => {
    await p.setViewportSize({ width: 760, height: 860 });
    await p.setContent(`<body style="margin:0;background:#fffdf5"><div style="position:relative;width:620px;height:860px;background:repeating-linear-gradient(#fffdf5 0 33px,#bcd2e8 33px 34px);padding:56px 60px 0 70px;box-sizing:border-box;font:italic 21px/34px 'DejaVu Serif',serif;color:#1d3a8c;letter-spacing:.3px"><div style="position:absolute;left:58px;top:0;bottom:0;border-left:2px solid #e59a9a"></div>${title ? `<div style="text-align:center;font-weight:bold;text-decoration:underline">${title}</div>` : ""}${paras.map((x) => `<div style="text-indent:30px">${x}</div>`).join("")}</div></body>`);
    await p.screenshot({ path: file, type: "jpeg", quality: 85 });
  };
  const a = path.join(OUT, "_hw1.jpg"), b = path.join(OUT, "_hw2.jpg");
  await mk("Showing Gratitude", [OCR_PARAS[0].replace("[illegible]", "that"), OCR_PARAS[1]], a);
  await mk("", [OCR_PARAS[2].replace("[?]", "")], b);
  await p.close();
  return [a, b];
}

// invented flat illustrations for the three "Being Courageous" pictures (the teacher would upload the real exam pictures)
async function scenePictures() {
  const scenes = [
    `<rect width="480" height="360" fill="#f3e9d2"/><rect y="270" width="480" height="90" fill="#b9854a"/><path d="M0 0h110q30 150 -10 290H0z" fill="#a4262c"/><path d="M480 0H370q-30 150 10 290h100z" fill="#a4262c"/><rect x="40" y="0" width="400" height="26" fill="#7a1d22"/>
     <ellipse cx="240" cy="338" rx="230" ry="22" fill="#3a3a4a"/><circle cx="60" cy="338" r="22" fill="#2b2b38"/><circle cx="120" cy="346" r="22" fill="#2b2b38"/><circle cx="360" cy="346" r="22" fill="#2b2b38"/><circle cx="420" cy="338" r="22" fill="#2b2b38"/>
     <rect x="205" y="170" width="70" height="100" rx="14" fill="#2f5fb3"/><circle cx="240" cy="140" r="30" fill="#f1c9a5"/><path d="M210 135q30 -45 62 0q-8 -12 -31 -12q-23 0 -31 12z" fill="#2a1d16"/><rect x="190" y="190" width="40" height="52" rx="3" fill="#fff" transform="rotate(-8 210 215)"/>
     <rect x="395" y="150" width="46" height="110" rx="12" fill="#6b4c9a"/><circle cx="418" cy="125" r="24" fill="#e7b995"/><path d="M394 120q24 -34 48 0q-10 -9 -24 -9q-14 0 -24 9z" fill="#555"/><path d="M395 190l-34 -8" stroke="#e7b995" stroke-width="9" stroke-linecap="round"/>`,
    `<rect width="480" height="360" fill="#cfe8f7"/><rect y="290" width="480" height="70" fill="#8cc084"/><circle cx="410" cy="60" r="34" fill="#ffd95a"/>
     <path d="M110 290L150 90" stroke="#555" stroke-width="10"/><path d="M165 290L185 90" stroke="#555" stroke-width="10"/><g stroke="#555" stroke-width="7"><path d="M125 230h46M130 190h46M135 150h46"/></g><path d="M150 85h58q150 20 190 205h-70q-30 -120 -118 -150z" fill="#e58a3c"/>
     <rect x="144" y="40" width="40" height="50" rx="10" fill="#3a8f5c"/><circle cx="164" cy="22" r="19" fill="#e7b995"/><path d="M146 18q18 -26 36 0z" fill="#2a1d16"/>
     <rect x="395" y="250" width="24" height="42" rx="8" fill="#d94f70"/><circle cx="407" cy="236" r="14" fill="#f1c9a5"/>`,
    `<rect width="480" height="360" fill="#efe6cf"/><rect y="280" width="480" height="80" fill="#c9b68f"/><rect x="40" y="40" width="170" height="250" fill="#8a6a46"/><rect x="62" y="64" width="126" height="90" fill="#bfe0ef"/><circle cx="188" cy="190" r="7" fill="#e6c14b"/>
     <path d="M290 330l22 -16 18 22 -24 12zM340 322l20 -10 8 20 -22 6z" fill="#3d7cc9"/><path d="M280 300q-8 -30 14 -34l24 4q22 6 14 34z" fill="#5a9be0" opacity=".55"/>
     <rect x="262" y="150" width="56" height="110" rx="14" fill="#2f5fb3"/><circle cx="290" cy="122" r="28" fill="#f1c9a5"/><path d="M262 118q28 -42 56 0z" fill="#2a1d16"/>
     <rect x="395" y="130" width="52" height="140" rx="14" fill="#7a4a8c"/><circle cx="421" cy="102" r="26" fill="#e7b995"/><path d="M396 98q25 -38 50 0z" fill="#666"/><text x="372" y="92" font-size="34" font-family="sans-serif" font-weight="bold" fill="#7a4a8c">?</text>`,
  ];
  const p = await ctx.newPage(); const files = [];
  for (let i = 0; i < scenes.length; i++) {
    await p.setViewportSize({ width: 480, height: 360 });
    await p.setContent(`<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">${scenes[i]}</svg></body>`);
    const f = path.join(OUT, `_scene${i + 1}.png`); await p.screenshot({ path: f }); files.push(f);
  }
  await p.close(); return files;
}
const admTok = (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "adminpass1" } })).data.token;
{
  const files = await scenePictures();
  const t = (await call(env, "/api/admin/topics", { token: admTok })).data.topics.find((x) => x.id === "seed-courage");
  const ids = [];
  for (const f of files) ids.push((await call(env, "/api/admin/topic-images", { method: "POST", token: admTok, raw: fs.readFileSync(f), mime: "image/png" })).data.id);
  await call(env, "/api/admin/topics/seed-courage", { method: "PUT", token: admTok, body: { title: t.title, tags: t.tags, active: true, pictures: t.pictures.map((p, i) => ({ description: p.description, image: ids[i] })) } });
}
const picsLoaded = () => page.waitForFunction(() => [...document.querySelectorAll("img[data-timg]")].every((i) => i.src.startsWith("blob:") && i.complete && i.naturalWidth > 0), null, { timeout: 15000 });

// ============ 1. Pupil: sign up ============
await page.goto("http://localhost:8787/");
await waitText(/Welcome/);
await page.addStyleTag({ content: "header.top{position:static !important}" });
await click('[data-act="authtab"][data-v="up"]');
await page.fill("#su-name", "Aisha"); await page.fill("#su-email", "aisha.rahman@example.com"); await page.fill("#su-pw", "password123");
await page.selectOption("#su-role", "parent"); await page.check("#su-consent");
await shot("fig-01-create-account");
await click('[data-act="signup"]');
await waitText(/My compositions/);

// ============ 2. Pupil: the wizard (typed) ============
await click('[data-act="new"]');
await waitText(/Choose a topic/);
await page.click('[data-act="pickTopic"]'); // first topic: Being Courageous
await shot("fig-03-step1-topic", { maxH: 700 });
await click('[data-act="wnext"]');
await waitText(/The pictures/);
await picsLoaded(); await wait(300);
await shot("fig-04-step2-pictures", { maxH: 900 });
await click('[data-act="wnext"]');
await page.fill("#w-text", ESSAY.join("\n\n"));
await page.dispatchEvent("#w-text", "input");
await page.focus("#w-text");
await shot("fig-05-step3-typing", { maxH: 800 });
await click('[data-act="wnext"]');
await waitText(/uses 1 credit/);
await shot("fig-07-step4-send", { maxH: 600 });
state.delayGradeMs = 6000;
await click('[data-act="wsend"]');
await waitText(/Marking in progress/);
await wait(1500);
await shot("fig-08-marking-in-progress", { maxH: 600 });
await page.waitForSelector(".score .big", { timeout: 90000 });
state.delayGradeMs = 0;
await waitText(/Vocabulary bank|couldn.t write the model essay/, 60000).catch(() => {}); // the model essay fills in by itself (shown on the Model essay tab)
const comp1 = sql(env).prepare("SELECT id FROM submissions ORDER BY created_at LIMIT 1").get().id;
sql(env).prepare("UPDATE submissions SET created_at = ? WHERE id = ?").run(day(2026, 12, 4), comp1);
await page.reload(); await waitText(/My compositions/);
await page.addStyleTag({ content: "header.top{position:static !important}" });
await page.locator('[data-act="open"]').first().click();
await page.waitForSelector(".score .big");

// ============ 3. Pupil: results ============
await page.evaluate(() => document.querySelector('[data-act="tab"][data-v="overview"]').click());
await shot("fig-10-overview", { maxH: 1500 });
await click('[data-act="tab"][data-v="essay"]');
await page.waitForSelector("#essay-box mark.m");
const halfway = page.locator('#essay-box mark.m', { hasText: "Half way" });
await halfway.click(); await click('[data-act="fixnote"]');
await page.locator("#essay-box mark.m", { hasText: "Jun Hao who always say" }).click();
await shot("fig-11-your-essay", { maxH: 1250 });
await click('[data-act="tab"][data-v="feedback"]');
await shot("fig-12-feedback", { maxH: 900 });
await shot("fig-12b-maturity", { sel: ".mat-card" });
await click('[data-act="tab"][data-v="model"]');
await waitText(/Vocabulary bank/);
await shot("fig-13-model-essay", { maxH: 1100 });

// ============ 4. Pupil: handwriting (Showing Gratitude) ============
const [hw1, hw2] = await handwritingPages();
await click('[data-act="home"]');
await click('[data-act="new"]'); await waitText(/Choose a topic/);
await page.locator('[data-act="pickTopic"]', { hasText: "Showing Gratitude" }).click(); await click('[data-act="wnext"]'); await click('[data-act="wnext"]');
await click('[data-act="itype"][data-v="handwritten"]');
await page.setInputFiles("#w-files", [hw1, hw2]);
await waitText(/Page 2/);
await shot("fig-06-step3-photos", { maxH: 800 });
await click('[data-act="wnext"]'); await click('[data-act="wsend"]');
await waitText(/Check what we read/);
await wait(1200); // let the two photos load
await shot("fig-09-check-what-we-read", { width: 840, maxH: 1700 });
const comp2 = sql(env).prepare("SELECT id FROM submissions WHERE input_type = 'handwritten'").get().id;
sql(env).prepare("UPDATE submissions SET created_at = ? WHERE id = ?").run(day(2026, 12, 2), comp2);

// ============ 5. A third (older) composition + the home screen ============
const uid = sql(env).prepare("SELECT id FROM users WHERE email = 'aisha.rahman@example.com'").get().id;
sql(env).prepare("INSERT INTO submissions (id,user_id,topic_title,pictures,input_type,pages,status,paragraphs,word_count,grade,content_score,content_band,language_score,language_band,total_score,marked_by,prompt_version,created_at,updated_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
  .run("00000000-0000-4000-8000-000000000003", uid, "Leadership", "[]", "typed", 0, "complete", JSON.stringify(ESSAY), 301, JSON.stringify(GRADE), 12, 3, 10, 3, 22, "gemini", "psle-grader-1.1", day(2026, 11, 28), day(2026, 11, 28), day(2026, 11, 28));
ledger(uid, 1, "guide-top-up");

// teacher adds an external marking to the first composition (so the pupil screens can show it)
await call(env, `/api/admin/submissions/${comp1}/external-marking`, { method: "POST", token: admTok, body: { source: "ChatGPT", text: EXTERNAL_MARKING, total: 23, content: 12, language: 11, share: true } });
await page.reload(); await waitText(/My compositions/); await page.addStyleTag({ content: "header.top{position:static !important}" });
await waitText(/Leadership/);
await shot("fig-02-home", { maxH: 800 });

// pupil: the Teacher's marking tab
await page.locator('[data-act="open"]').first().click();
await waitText(/Your teacher added a second marking/);
await page.locator(".tabs button", { hasText: "Teacher" }).click();
await shot("fig-22-teachers-marking", { maxH: 1000 });

// phone-size views
await page.setViewportSize({ width: 390, height: 844 });
await page.locator(".tabs button", { hasText: "Overview" }).click();
await shot("fig-14a-phone-overview", { width: 390, maxH: 760 });
await page.locator(".tabs button", { hasText: "Your essay" }).click();
await page.waitForSelector("#essay-box mark.m");
await page.locator("#essay-box mark.m.c").first().click();
await shot("fig-14b-phone-note", { width: 390, maxH: 760 });
await page.locator(".tabs button", { hasText: "Feedback" }).click();
await shot("fig-14c-phone-maturity", { width: 390, sel: ".mat-card" });

// ============ 5b. v1.1: make it better (habit + redraft), XP earned, My progress ============
await page.setViewportSize({ width: 600, height: 900 });
await page.addStyleTag({ content: "#toast{display:none !important}" });
await page.locator(".tabs button", { hasText: "Overview" }).click();
await page.waitForSelector('[data-act="redraft"]');
await click('[data-act="takehabit"]'); await waitText(/Your habit:/);
await shot("fig-28-make-it-better", { sel: '.card:has([data-act="redraft"])' });
await click('[data-act="redraft"]'); await page.waitForSelector("#rd-text");
await shot("fig-29-redraft", { maxH: 1400 });
await page.evaluate((fixes) => { const t = document.querySelector("#rd-text"); for (const [q, c] of fixes) t.value = t.value.split(q).join(c); t.value = t.value.split(" ").map((w, i) => (i % 29 === 0 && w.length > 5 ? w + "," : w)).join(" "); t.dispatchEvent(new Event("input", { bubbles: true })); }, GRADE.log.map((x) => [x.quote, x.correction || x.rewrite || x.quote]));
await click('[data-act="rdsend"]');
await waitText(/for your redraft/, 120000);
await page.waitForSelector(".gain");
await shot("fig-30-xp-earned", { sel: ".gain" });
await page.locator('#top [data-act="progress"]').click(); await waitText(/My progress/); await wait(500);
await shot("fig-26-progress", { maxH: 900 });
await shot("fig-27c-skill-map", { sel: ".skillmap-card" });
await shot("fig-27-skills", { sel: ".mtiles" });
await shot("fig-27b-badges", { sel: ".gbdgs" });

// ============ 6. Teacher console ============
// a few more pupils for the Users tab
for (const [name, email, credits] of [["Ravi K.", "ravi.k@example.com", 2], ["Hui Min", "huimin.tan@example.com", 1], ["Daniel Ong", "daniel.ong@example.com", 3]]) {
  const s = (await call(env, "/api/signup", { method: "POST", body: { email, password: "password123", displayName: name, consent: true } })).data;
  const u = sql(env).prepare("SELECT id FROM users WHERE email = ?").get(email).id;
  ledger(u, credits - 4, "guide-" + u);
}
// v1.1: a small class history so the teacher's Analytics tab has something to show
{
  const variant = (delta, lens, total) => { const g = JSON.parse(JSON.stringify(GRADE)); for (const k of Object.keys(g.areas)) g.areas[k].band = Math.max(1, Math.min(5, g.areas[k].band + delta)); for (const k of Object.keys(g.maturity.lenses)) g.maturity.lenses[k].rating = lens; return g; };
  const tweak = (arr) => arr.map((p) => p.split(" ").map((w, i) => (i % 6 === 0 ? "x" + w : w)).join(" "));
  const put = (email, id, topic, when, total, delta, lens, parent) => { const u = sql(env).prepare("SELECT id FROM users WHERE email = ?").get(email).id; const t = when; const paras = parent ? tweak(ESSAY) : ESSAY; sql(env).prepare("INSERT INTO submissions (id,user_id,topic_title,pictures,input_type,pages,status,paragraphs,word_count,grade,content_score,content_band,language_score,language_band,total_score,marked_by,prompt_version,created_at,updated_at,completed_at,parent_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id, u, topic, "[]", "typed", 0, "complete", JSON.stringify(paras), 300, JSON.stringify(variant(delta, lens, total)), 12, 3, 10, 3, total, "gemini", "psle-grader-1.1", t, t, t, parent || null); };
  const G = (n) => "00000000-0000-4000-8000-0000000001" + String(n).padStart(2, "0");
  put("ravi.k@example.com", G(1), "Being Courageous", day(2026, 11, 9), 18, -1, "Needs Work");
  put("ravi.k@example.com", G(2), "Leadership", day(2026, 11, 16), 21, 0, "Developing");
  put("ravi.k@example.com", G(3), "Being Courageous", day(2026, 11, 23), 23, 0, "Developing");
  put("ravi.k@example.com", G(4), "Being Courageous", day(2026, 11, 24), 25, 1, "Developing", G(3));
  put("ravi.k@example.com", G(5), "Showing Gratitude", day(2026, 12, 2), 26, 1, "Strong");
  put("huimin.tan@example.com", G(6), "Leadership", day(2026, 10, 27), 22, 0, "Developing");
  put("huimin.tan@example.com", G(7), "Being Courageous", day(2026, 11, 3), 21, 0, "Developing");
  put("huimin.tan@example.com", G(8), "Showing Gratitude", day(2026, 11, 10), 21, -1, "Needs Work");
  put("daniel.ong@example.com", G(9), "Being Courageous", day(2026, 12, 1), 24, 0, "Developing");
  put("daniel.ong@example.com", G(10), "Being Courageous", day(2026, 12, 3), 27, 1, "Strong", G(9));
  for (const [step, n] of [[1, 9], [2, 8], [3, 6], [4, 5]]) for (let i = 0; i < n; i++) sql(env).prepare("INSERT INTO events (id,user_id,type,step,ref,created_at) VALUES (?,?,?,?,?,?)").run("ev" + step + "-" + i, "u" + i, "wizard_step", step, "r" + i, Date.now() - i * 3600000);
}
await page.setViewportSize({ width: 520, height: 900 });
await click('[data-act="logout"]');
await waitText(/Welcome/);
await click('[data-act="authtab"][data-v="admin"]');
await page.fill("#ad-user", "teacher_admin"); await page.fill("#ad-pw", "adminpass1"); await page.focus("#ad-pw");
await shot("fig-15-teacher-signin", { maxH: 600 });
await click('[data-act="adminlogin"]');
await waitText(/credits pupils still hold/);
await shot("fig-16-console-overview", { maxH: 600 });

await click('[data-act="atab"][data-v="subs"]'); await waitText(/Being Courageous/);
await page.locator('[data-act="asub"]').first().click();
await waitText(/Student text/);
await shot("fig-17-console-compositions", { width: 760, maxH: 1300 });
// external marking form (fill + save, so it shows the Remove button)
await page.fill("#x-src", "ChatGPT"); await page.fill("#x-tot", "23"); await page.fill("#x-con", "12"); await page.fill("#x-lan", "11");
await shot("fig-20-external-form", { width: 760, sel: ".card:has(#x-text)" });

await click('[data-act="atab"][data-v="users"]'); await waitText(/Ravi K/);
await shot("fig-18-console-users", { width: 760, maxH: 900 });
await click('[data-act="atab"][data-v="topics"]'); await page.waitForSelector("[data-topic]");
await picsLoaded(); await wait(300);
await shot("fig-19-console-topics", { width: 760, sel: "[data-topic]" });
await click('[data-act="atopicnew"]'); await page.waitForSelector('[data-topic="new"]');
await page.locator('[data-topic="new"] .tf-title').fill("Being Kind");
await shot("fig-19b-new-topic", { width: 760, sel: '[data-topic="new"]' });
await click('[data-act="atab"][data-v="analytics"]'); await waitText(/First → latest/); await wait(300);
await shot("fig-31-analytics-growth", { width: 980, maxH: 1500 });
await click('button.mini-map[data-email="ravi.k@example.com"]'); await waitText(/Back to Analytics/); await wait(300);
await shot("fig-34-pupil-profile", { width: 760, maxH: 2300 });
await click('[data-act="apupilclose"]'); await waitText(/First → latest/);
await click('[data-act="ansub"][data-v="weak"]'); await waitText(/Most common errors and craft notes/);
await shot("fig-32-analytics-weak", { width: 760, maxH: 1800 });
await click('[data-act="ansub"][data-v="engage"]'); await waitText(/Writing per week/);
await shot("fig-33-analytics-engagement", { width: 760, maxH: 1800 });
await click('[data-act="atab"][data-v="external"]'); await waitText(/Get a second marking/);
await shot("fig-21-console-external-ai", { width: 760, maxH: 1200 });
sql(env).prepare("UPDATE config SET value = '1' WHERE key = 'signup_bonus'").run();
await click('[data-act="atab"][data-v="settings"]'); await page.waitForSelector("#s-bonus");
{ // one picture covering the Credits and Marking-rules cards
  await page.setViewportSize({ width: 760, height: 1400 }); await wait(300);
  const a = await page.locator(".card:has(#s-bonus)").first().boundingBox(), b = await page.locator(".card:has(#s-hard)").first().boundingBox();
  await page.screenshot({ path: path.join(OUT, "fig-23-settings-credits.png"), clip: { x: a.x, y: a.y, width: a.width, height: b.y + b.height - a.y } }); console.log("shot fig-23-settings-credits");
}
await shot("fig-24-settings-ai", { width: 760, sel: ".card:has(#s-gem)" });
await click('[data-act="atab"][data-v="ai"]'); await waitText(/Who marked compositions/);
await shot("fig-25-ai-health", { width: 760, maxH: 900 });

// ============ v1.2: desktop console (sidebar), light and dark ============
await click('[data-act="atab"][data-v="analytics"]'); await waitText(/First → latest/); await wait(300);
await shot("fig-40-console-desktop-light", { width: 1366, maxH: 900 });
await page.emulateMedia({ colorScheme: "dark" }); await wait(300);
await shot("fig-41-console-desktop-dark", { width: 1366, maxH: 900 });
await click('button.mini-map[data-email="ravi.k@example.com"]'); await waitText(/Back to Analytics/); await wait(300);
await shot("fig-42-profile-dark", { width: 760, maxH: 1400 });
await page.emulateMedia({ colorScheme: "light" });
await click('[data-act="atab"][data-v="overview"]'); await waitText(/Class at a glance/); await wait(400);
await shot("fig-43-class-overview", { width: 1366, maxH: 1100 });

await browser.close(); server.close();
for (const f of fs.readdirSync(OUT).filter((x) => x.startsWith("_"))) fs.rmSync(path.join(OUT, f), { force: true });
console.log("done:", fs.readdirSync(OUT).length, "screenshots in", OUT);
process.exit(0);
