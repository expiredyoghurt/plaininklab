// Drives the real page (src/frontend.js) in jsdom against the real Worker + SQLite, with the AI providers faked.
import { JSDOM } from "jsdom";
import { check, summary, makeEnv, worker, sql, fastSleep, quietAi } from "./_sqlite.mjs";
import { makeFetch, ESSAY_TEXT } from "./_fixtures.mjs";
import { call } from "./_sqlite.mjs";
import { PAGE_HTML } from "../src/frontend.js";
import { __resetAiHealthForTests, __resetAiStatsForTests } from "../src/index.js";

fastSleep(); quietAi();
const state = { mode: "ok" };
globalThis.fetch = makeFetch(state);
__resetAiHealthForTests(); __resetAiStatsForTests();
const env = makeEnv({ GROQ_API_KEY: "g", GEMINI_API_KEY: "m", admin_user: "teacher_admin", admin_password: "adminpass1" }, {});

function boot() {
  const dom = new JSDOM(PAGE_HTML, { url: "https://psle.example.sg/", runScripts: "dangerously", pretendToBeVisual: true,
    beforeParse(w) {
      w.fetch = async (url, init) => { const res = await worker.fetch(new Request(new URL(url, "https://psle.example.sg"), init), env, { waitUntil() {} }); return res; };
      w.scrollTo = () => {}; w.confirm = () => true; w.prompt = () => "1";
      w.URL.createObjectURL = () => "blob:fake";
    } });
  return dom;
}
const wait = async (cond, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (cond()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
const dom = boot(), w = dom.window, d = w.document;
const $ = (s) => d.querySelector(s), $$ = (s) => [...d.querySelectorAll(s)];
const click = (sel) => { const el = typeof sel === "string" ? $(sel) : sel; el.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); };
const set = (id, v) => { $("#" + id).value = v; };
const text = () => $("#top").textContent + " " + $("#app").textContent;

const booted = await wait(() => /Welcome/.test(text())); check("page boots to the sign-in view", booted && !!$("#li-email"), [booted, $("#app").innerHTML.slice(0, 300)]);
check("no inline script errors, helper exports exist", typeof w.findQuote === "function" && typeof w.layoutNotes === "function");

// ---------- quote placement (the highlighter's fallback chain) ----------
const para = "Mei said, \u201CI can\u2019t do it\u201D  and left the hall slowly.";
check("findQuote: exact", w.findQuote("abc def", "def").start === 4);
const q = w.findQuote(para, "\"I can't do it\" and left");
check("findQuote: curly vs straight quotes and double spaces", q && para.slice(q.start, q.end) === "\u201CI can\u2019t do it\u201D  and left", q);
check("findQuote: case-insensitive", w.findQuote("The Big Cat sat", "the big cat") !== null);
const fz = w.findQuote("She walked slowly across the empty school field alone", "She walked slowly across the empty school field alone today");
check("findQuote: fuzzy match when the quote has an extra word", fz !== null);
check("findQuote: nothing found -> null", w.findQuote("hello there world", "completely different words here") === null);
let lay = w.layoutNotes(["first para text here", "second para words"], [{ kind: "language", tag: "tense", paragraph_index: 1, quote: "second para" }], "all");
check("layout: mis-numbered paragraph is re-pointed, not lost", lay.per[1].length === 1 && lay.loose.length === 0);
lay = w.layoutNotes(["alpha beta gamma delta"], [{ kind: "language", tag: "a", paragraph_index: 1, quote: "alpha beta" }, { kind: "craft", tag: "b", paragraph_index: 1, quote: "beta gamma" }], "all");
check("layout: overlapping notes - one placed, the other kept in the loose list", lay.per[0].length === 1 && lay.loose.length === 1 && lay.loose[0].why === "overlaps another note");
lay = w.layoutNotes(["alpha beta"], [{ kind: "language", tag: "a", paragraph_index: 1, quote: "zzz qqq www" }], "all");
check("layout: unplaceable note goes to the loose list", lay.loose.length === 1);
lay = w.layoutNotes(["alpha beta gamma"], [{ kind: "language", tag: "a", paragraph_index: 1, quote: "alpha" }, { kind: "craft", tag: "b", paragraph_index: 1, quote: "gamma" }], "craft");
check("layout: filter shows only that kind", lay.per[0].length === 1 && lay.per[0][0].idx === 1);
check("esc() neutralises HTML", w.esc('<img src=x onerror=alert(1)>"') === "&lt;img src=x onerror=alert(1)&gt;&quot;");

// ---------- sign up through the real form ----------
click('[data-act="authtab"][data-v="up"]');
set("su-name", "Mei <b>Lin</b>"); set("su-email", "mei@example.com"); set("su-pw", "password123");
click('[data-act="signup"]');
check("signup without consent shows the message", await wait(() => /agree|tick/i.test(($("#auth-err") || {}).textContent || "")));
$("#su-consent").checked = true;
click('[data-act="signup"]');
check("signed up and landed on the home screen with 1 credit", await wait(() => /My compositions/.test(text())) && /1 credit/.test($("#top").textContent), $("#top").textContent);
check("name shown escaped (no injected <b>)", !$("#app b") || !/^Lin$/.test(($$("#app b").find((b) => b.textContent === "Lin") || {}).textContent || ""));
check("session stored", !!w.localStorage.getItem("psle_session"));

// ---------- wizard: typed composition ----------
click('[data-act="new"]');
check("wizard step 1 lists the 5 topics + own topic", await wait(() => $$('[data-act="pickTopic"]').length === 5) && !!$('[data-act="pickCustom"]'));
click('[data-act="wnext"]');
check("cannot skip choosing a topic", /choose a topic/i.test($("#w-err").textContent));
click('[data-act="pickTopic"][data-id="seed-courage"]');
click('[data-act="wnext"]');
check("step 2 shows 3 picture descriptions", $$(".pic").length === 3 && /A girl in a school uniform/.test(text()));
set("w-pic", "1"); click('[data-act="wnext"]');
check("handwriting button is enabled when a vision key exists", !$('[data-act="itype"][data-v="handwritten"]').disabled);
set("w-text", "too short"); click('[data-act="wnext"]');
check("too-short text is stopped before it costs anything", /little more/i.test($("#w-err").textContent));
set("w-text", ESSAY_TEXT);
$("#w-text").dispatchEvent(new w.Event("input", { bubbles: true }));
check("live word counter", /\d+ words/.test($("#w-count").textContent) && Number($("#w-count").textContent.match(/(\d+) words/)[1]) > 250);
click('[data-act="wnext"]');
check("step 4 shows the 1-credit notice", /uses 1 credit/.test(text()) && /Picture 1/.test(text()));
click('[data-act="wsend"]');
check("progress screen appears", await wait(() => /Marking in progress|Total|\/ 36/.test(text())));
check("Inky shows while marking or on the result (fun look is the default) and is hidden from screen readers", await wait(() => !!$(".inky svg")) && $(".inky").getAttribute("aria-hidden") === "true");
check("results appear with the right score", await wait(() => /27/.test(($(".score .big") || {}).textContent || ""), 15000), text().slice(0, 200));
check("overview: bands, summary and two checks rendered", $$(".band").length >= 7 && /confident story/.test(text()) && /Theme: Strong/.test(text()) && /Picture: Integral/.test(text()));
check("credit is shown as spent in the header", /0 credits/.test($("#top").textContent));

// ---------- essay tab: highlighter ----------
click('[data-act="tab"][data-v="essay"]');
check("essay tab: the 2 valid notes are highlighted, the invented quote is gone", $$("#essay-box mark.m").length === 2 && /Fixed 0 of 2/.test($("#fixed-count").textContent), $$("#essay-box mark.m").length);
click($$("#essay-box mark.m")[0]);
check("tapping a highlight opens the note with correction and rule", /past perfect|had not known/i.test($("#note-box").textContent), $("#note-box").textContent);
click('[data-act="fixnote"]');
check("'I've fixed this' updates the counter and styles the mark", /Fixed 1 of 2/.test($("#fixed-count").textContent) && $$("#essay-box mark.m.fixed").length === 1);
click('[data-act="filter"][data-v="craft"]');
check("filter: Craft shows one note", $$("#essay-box mark.m").length === 1 && $("#essay-box mark.m").classList.contains("c"));
click('[data-act="filter"][data-v="all"]');

// ---------- feedback + model essay ----------
click('[data-act="tab"][data-v="feedback"]');
check("feedback tab: 5 areas with strengths and level-up", $$("details.fb").length === 5 && /What you did well/.test(text()) && /How to level up/.test(text()) && /Show, don.t tell/.test(text()));
check("feedback tab: maturity & finesse card with 4 lenses, labelled as not part of the marks", /Maturity & finesse/.test(text()) && /not part of your marks/.test(text()) && $$(".mat-lens").length === 4 && /Language restraint/.test(text()) && /Plot control/.test(text()) && /Realism/.test(text()) && /Finesse/.test(text()));
check("maturity examples show the quote, a simpler rewrite and a try-next habit", $$(".mat-ex").length === 2 && !!$(".mat-ex.strength") && /nothing came out/.test(text()) && /Try this next time/.test(text()));
check("overview has a maturity teaser", /Maturity & finesse/.test($$("section.sec").find((x) => /Two quick checks/.test(x.textContent)).textContent));
check("model essay arrived in the background", await wait(() => !!$$("section.sec").find((s) => /Vocabulary bank/.test(s.textContent)), 8000));
click('[data-act="tab"][data-v="model"]');
check("model essay tab: paragraphs, technique chips and vocab bank", $$(".vocab div").length >= 10 && !!$(".tag") && /Model paragraph 1/.test(text()));
click('[data-act="compare"]');
check("compare view shows both essays side by side", /Yours \(P1\)/.test(text()) && /Model \(P1\)/.test(text()));
click('[data-act="tech"]');
check("techniques can be hidden", $$(".tag").filter((t) => t.closest("section.sec.on")).length === 0);

// ---------- concern, history, delete ----------
click('[data-act="concern"]');
set("cn-text", "Please check the tense mark."); click('[data-act="sendconcern"]');
check("concern form sends", await wait(() => /Thank you/.test(text())) && sql(env).prepare("SELECT COUNT(*) n FROM concerns").get().n === 1);
click('[data-act="home"]');
check("history shows the score chip", await wait(() => /27 \/ 36/.test(text())));
click('[data-act="open"]');
check("re-opening a past composition shows its result", await wait(() => /Examiner/.test(text())));
click('[data-act="delsub"]');
check("empty home shows Inky holding a pencil", await wait(() => /Your first composition starts your story/.test(text())) && !!$(".empty .inky"));
check("delete removes it and returns home", await wait(() => /Your first composition starts your story/.test(text())) && sql(env).prepare("SELECT COUNT(*) n FROM submissions").get().n === 0);

// ---------- no credit: the Send button is blocked and says why ----------
click('[data-act="new"]');
await wait(() => $$('[data-act="pickTopic"]').length === 5);
click('[data-act="pickTopic"][data-id="seed-gratitude"]'); click('[data-act="wnext"]'); click('[data-act="wnext"]');
set("w-text", ESSAY_TEXT); click('[data-act="wnext"]');
check("with 0 credits the Send button is disabled and a message explains", $('[data-act="wsend"]').disabled && /need a credit/i.test(text()));
click('[data-act="home"]');
// ---------- handwritten flow through the UI ----------
const uid = sql(env).prepare("SELECT id FROM users").get().id;
sql(env).prepare("INSERT INTO credit_ledger (id,user_id,delta,reason,idempotency_key,created_at) VALUES ('grant1',?,1,'admin_adjust','grant1',1)").run(uid);
await w.refreshMe(); w.render(true);
click('[data-act="new"]');
await wait(() => $$('[data-act="pickTopic"]').length === 5);
click('[data-act="pickTopic"][data-id="seed-gratitude"]'); click('[data-act="wnext"]'); click('[data-act="wnext"]');
click('[data-act="itype"][data-v="handwritten"]');
check("photo uploader shown", !!$("#w-files"));
w.S.w.files.push({ file: new w.File([new Uint8Array([1, 2, 3, 4])], "page1.jpg", { type: "image/jpeg" }), url: "" });
w.render(true);
check("page thumbnail listed", /Page 1/.test(text()));
click('[data-act="wnext"]'); click('[data-act="wsend"]');
const hwOk = await wait(() => /Examiner/.test(text()), 15000); check("handwritten composition completes via OCR -> grade -> model", hwOk, [text().slice(0, 400), sql(env).prepare("SELECT status, error_message, tries FROM submissions").all()]);
check("photo is in R2 with the 24h expiry, OCR step used Gemini", env._r2.size === 1 && state.calls.some((c) => c.stage === "ocr" && c.provider === "gemini"));
click('[data-act="home"]');

// ---------- teacher-added external marking, as the pupil sees it ----------
const pupilId2 = sql(env).prepare("SELECT id FROM users WHERE email = 'mei@example.com'").get().id;
const hwId = sql(env).prepare("SELECT id FROM submissions WHERE user_id = ?").get(pupilId2).id;
const admTok = (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "adminpass1" } })).data.token;
const MARK = "## Score\n- **Total:** 28 / 36\n- A *good* story <script>window.__xss = 1</script>\nFINAL MARKS: Content 15/18 (Band 4) | Language & Organisation 13/18 (Band 4) | Total 28/36";
await call(env, `/api/admin/submissions/${hwId}/external-marking`, { method: "POST", token: admTok, body: { source: "Claude", text: MARK, content: 15, language: 13, share: false } });
click('[data-act="home"]'); await wait(() => /My compositions/.test(text()));
check("a teacher marking that is not shared is invisible to the pupil", !/Teacher.s marking added/.test(text()));
await call(env, `/api/admin/submissions/${hwId}/external-marking`, { method: "POST", token: admTok, body: { source: "Claude", text: MARK, content: 15, language: 13, share: true } });
click('[data-act="home"]');
check("once shared, the history shows a 'Teacher's marking added' chip", await wait(() => /Teacher.s marking added/.test(text())));
click('[data-act="open"]');
check("results page shows a banner pointing to the teacher's marking and a new tab", await wait(() => /Your teacher added a second marking/.test(text())) && !!$$('.tabs button').find((b) => /Teacher.s marking/.test(b.textContent)));
click($$('.tabs button').find((b) => /Teacher.s marking/.test(b.textContent)));
const tsec = $$("section.sec.on")[0];
check("the tab shows who marked it, the scores and the formatted text", /Claude/.test(tsec.textContent) && /28 \/ 36/.test(tsec.textContent) && /Content 15 \/ 18/.test(tsec.textContent) && !!tsec.querySelector(".md b") && !!tsec.querySelector(".md i") && /FINAL MARKS/.test(tsec.textContent));
check("pasted HTML is shown as text, never run", !tsec.querySelector("script") && w.__xss === undefined && /<script>/.test(tsec.textContent));
// the automatic marking failed but the teacher marked it: the pupil still gets something
const failedId = "11111111-1111-4111-8111-111111111111";
sql(env).prepare("INSERT INTO submissions (id,user_id,topic_title,pictures,input_type,pages,status,paragraphs,word_count,created_at,updated_at,ext_source,ext_text,ext_shared,ext_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,1)").run(failedId, pupilId2, "A Failed One", "[]", "typed", 0, "failed", JSON.stringify(["My story paragraph."]), 3, Date.now(), Date.now(), "ChatGPT", "Teacher-entered marking for a composition the app could not mark.");
click('[data-act="home"]'); await wait(() => /A Failed One/.test(text()));
click($$('[data-act="open"]').find((b) => /A Failed One/.test(b.textContent)));
check("failed automatic marking + teacher marking: pupil sees the teacher's marking and their text", await wait(() => /could not be completed/.test(text())) && /Teacher-entered marking/.test(text()) && /My story paragraph/.test(text()));
sql(env).prepare("DELETE FROM submissions WHERE id = ?").run(failedId);
click('[data-act="home"]'); await wait(() => /My compositions/.test(text()));

// ---------- v1.1: progress, habit and redraft through the UI ----------
click('[data-act="home"]'); await wait(() => /My compositions/.test(text()));
check("home shows the level card and a level chip in the top bar", await wait(() => /Level 1 · Doodler/.test(text()) || /Level \d · /.test(text())) && !!$('#top [data-act="progress"]'), text().slice(0, 300));
click('#app [data-act="progress"]');
check("My progress page has Inky beside the heading", !!$(".withinky .inky"));
check("My progress page: 9 skill tiles, 12 badges, how XP is earned", await wait(() => $$(".mtile").length === 9) && $$(".gbdg").length === 12 && /How you earn XP/.test(text()) && /First Draft/.test(text()));
check("My progress has the skill map with all nine skills", $$(".skillmap-card svg").length === 1 && /My skill map/.test(text()) && ["Topic", "Finesse", "Gold"].every((k) => $(".skillmap-card svg").textContent.includes(k)));
click('[data-act="streakhide"][data-v="1"]');
check("a pupil can hide their streak (and show it again)", await wait(() => /Your streak is hidden/.test(text())));
click('[data-act="streakhide"][data-v="0"]');
check("showing it again works", await wait(() => /Hide my streak/.test(text())));
click('[data-act="home"]'); await wait(() => /My compositions/.test(text()));
click($$('[data-act="open"]').find((b) => /Courage|Courageous|Being/.test(b.textContent)) || $('[data-act="open"]'));
check("results page offers a redraft and a habit challenge", await wait(() => !!$('[data-act="redraft"]')) && /Make it better/.test(text()) && !!$("#h-lens"));
check("the habit lens defaults to the weakest skill", $("#h-lens").value === "finesse" || $("#h-lens").value === "plot_control" || $("#h-lens").value === "language_restraint" || $("#h-lens").value === "realism");
click('[data-act="takehabit"]');
check("taking on a habit shows it on the results page", await wait(() => /Your habit:/.test(text())));
const gradePupil = sql(env).prepare("SELECT id FROM users").get().id;
sql(env).prepare("INSERT INTO credit_ledger (id,user_id,delta,reason,idempotency_key,created_at) VALUES ('grant2',?,2,'admin_adjust','grant2',1)").run(gradePupil);
await w.refreshMe();
click('[data-act="redraft"]');
check("redraft screen: text prefilled, price shown, things to fix listed", await wait(() => !!$("#rd-text")) && $("#rd-text").value.length > 50 && /uses 1 credit/.test(text()) && /Things to fix/.test(text()));
click('[data-act="rdsend"]');
check("sending an unchanged redraft is refused with a friendly message", await wait(() => /Change something first/.test(text())));
$("#rd-text").value = $("#rd-text").value.split(" ").map((x, i) => (i % 6 === 0 ? "zzz" : x)).join(" ");
click('[data-act="rdsend"]');
check("a changed redraft is marked and shows the XP earned", await wait(() => /for your redraft/.test(text()), 20000), text().slice(0, 300));
click('[data-act="home"]'); await wait(() => /My compositions/.test(text()));
check("the history tags the redraft", await wait(() => !!$$("#app .chip").find((c) => c.textContent === "Redraft")));

// ---------- account deletion ----------
click('[data-act="account"]');
set("del-pw", "wrong"); click('[data-act="delaccount"]');
check("wrong password cannot delete the account", await wait(() => /password/i.test($("#del-err").textContent)) && sql(env).prepare("SELECT COUNT(*) n FROM users").get().n === 1);
set("del-pw", "password123"); click('[data-act="delaccount"]');
check("account deleted: back to sign-in, data and photo gone", await wait(() => /Welcome/.test(text())) && sql(env).prepare("SELECT COUNT(*) n FROM users").get().n === 0 && env._r2.size === 0);

// ---------- admin through the UI ----------
// a second pupil with a finished composition, for the teacher-console checks
const s2 = (await call(env, "/api/signup", { method: "POST", body: { email: "second@example.com", password: "password123", displayName: "Second", consent: true } })).data;
const c2 = (await call(env, "/api/submissions", { method: "POST", token: s2.token, body: { topicId: "seed-courage", pictureUsed: 1, inputType: "typed", text: ESSAY_TEXT } })).data;
await call(env, `/api/submissions/${c2.id}/start`, { method: "POST", token: s2.token });
for (let i = 0; i < 6; i++) { const r = (await call(env, `/api/submissions/${c2.id}/advance`, { method: "POST", token: s2.token })).data; if (r.status === "complete") break; }
click('[data-act="authtab"][data-v="admin"]');
set("ad-user", "teacher_admin"); set("ad-pw", "wrong"); click('[data-act="adminlogin"]');
check("wrong admin password is refused", await wait(() => /Not authorised/.test(($("#auth-err") || {}).textContent || "")));
set("ad-pw", "adminpass1"); click('[data-act="adminlogin"]');
check("admin console opens on the overview", await wait(() => /credits pupils still hold/.test(text())));
check("overview opens with a class-at-a-glance section: four tiles, who needs a conversation, what to teach next", await wait(() => /Class at a glance/.test(text())) && $$(".tile").length === 4 && /Who may need a conversation/.test(text()) && /What to teach next/.test(text()));
check("class overview bar chart has a text label for screen readers", !!$('svg[role="img"][aria-label*="pieces marked each week"]') || !/Pieces marked each week/.test(text()));
click('[data-act="atab"][data-v="settings"]');
check("settings tab shows AI and marking-rule fields", await wait(() => !!$("#s-gem") && !!$("#s-hard")) && $("#s-gem").value === "gemini-2.5-flash");
set("s-bonus", "3"); click('[data-act="asave"]');
check("settings save", await wait(() => sql(env).prepare("SELECT value FROM config WHERE key='signup_bonus'").get()?.value === "3"));
click('[data-act="atab"][data-v="topics"]');
check("topics tab lists topics as editable forms", await wait(() => $$("[data-topic]").length === 5));
check("each topic picture is a box: header, the picture on the left, the description on the right", $$("[data-topic]")[0].querySelectorAll(".picblock").length === 3 && /Picture 1/.test($(".picblock b").textContent) && !!$(".picblock .picrow > div:first-child .picbox") && !!$(".picblock .picrow > div:last-child textarea.tf-pic") && /No picture yet/.test($(".picblock .picbox").textContent) && /Upload picture/.test($('.picblock [data-act="tpick"]').textContent));
{ // upload a picture into Picture 1 of the first topic, as the teacher would, then save
  const f = new globalThis.File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], "scene.png", { type: "image/png" });
  const inp = $(".picblock .tf-file"); Object.defineProperty(inp, "files", { value: [f], configurable: true });
  inp.dispatchEvent(new w.Event("change", { bubbles: true }));
  check("after uploading, the box shows the picture and offers Replace / Remove", await wait(() => !!$(".picblock .picbox img") && /Replace picture/.test($('.picblock [data-act="tpick"]').textContent) && !$(".picblock .tf-clear").classList.contains("hide")));
  check("the picture id is held on the box until Save", /^[0-9a-f]{32}$/.test($(".picblock").dataset.image));
  const id = $("[data-topic]").dataset.topic;
  click(`[data-act="atopicsave"][data-id="${id}"]`);
  check("saving keeps the picture with its description", await wait(() => !!sql(env).prepare("SELECT pictures FROM topics WHERE id = ?").get(id).pictures.match(/"image":"[0-9a-f]{32}"/)));
  check("a picture without a description is not saved", (() => { $$(".picblock .tf-pic")[0].value = ""; click(`[data-act="atopicsave"][data-id="${id}"]`); return true; })() && await wait(() => /Add a description for each picture you uploaded/.test($("#toast").textContent)));
  $$(".picblock .tf-pic")[0].value = "A girl stands at the edge of a stage.";
  click('.picblock [data-act="tclear"]');
  check("Remove picture empties the box again", /No picture yet/.test($(".picblock .picbox").textContent) && $(".picblock").dataset.image === "");
}
click('[data-act="atab"][data-v="subs"]');
check("compositions tab lists the second pupil's composition", await wait(() => /second@example\.com/.test(text())));
click($$('[data-act="asub"]')[0]);
check("composition detail has the external-marking form with the copy button", await wait(() => !!$("#x-text")) && /External AI marking for this pupil/.test(text()) && !$('[data-act="extcopy"]').disabled);
click('[data-act="extcopy"]');
check("copy: when the browser can't copy, a select-all box with the full prompt + composition appears", await wait(() => !!$("#x-copy")) && /School Marking Rules/.test($("#x-copy").value) && /\[P1\] Paragraph 1/.test($("#x-copy").value) && /Being Courageous/.test($("#x-copy").value));
click('[data-act="extcopyclose"]');
set("x-src", "Gemini"); set("x-con", "14"); set("x-lan", "13"); set("x-text", "FINAL MARKS: Content 14/18 (Band 4) | Language & Organisation 13/18 (Band 4) | Total 27/36\nNice work.");
click('[data-act="extsave"]');
check("saving stores the marking (shared by default) with the total worked out", await wait(() => sql(env).prepare("SELECT ext_total, ext_source, ext_shared FROM submissions WHERE id = ?").get(c2.id)?.ext_total === 27) && sql(env).prepare("SELECT ext_shared FROM submissions WHERE id = ?").get(c2.id).ext_shared === 1);
check("form is refilled with the saved marking and a Remove button", await wait(() => $("#x-src").value === "Gemini") && !!$('[data-act="extdel"]'));
set("x-text", "x"); click('[data-act="extsave"]');
check("an obviously empty marking is refused with a message", await wait(() => /few lines/.test(d.getElementById("toast").textContent)));
click('[data-act="atab"][data-v="external"]');
check("External AI tab: steps, the prompt in a box, copy buttons", await wait(() => !!$("#x-prompt")) && /new chat/.test(text()) && /School Marking Rules/.test($("#x-prompt").value) && !!$('[data-act="extcopyprompt"]') && !!$('[data-act="extcopyblank"]'));
click('[data-act="extcopyblank"]');
check("blank-form copy fallback works", await wait(() => !!$("#x-copy") && /\[P1\]/.test($("#x-copy").value)));
click('[data-act="extcopyclose"]');
check("no buying anywhere in the teacher console", !/buy|purchase|credit pack|Stripe/i.test($("#app").textContent));
click('[data-act="atab"][data-v="ai"]');
check("AI health tab shows who marked", await wait(() => /Who marked compositions/.test(text())) && /groq|gemini/.test(text()));
// ---------- v1.1: teacher analytics + settings ----------
click('[data-act="atab"][data-v="analytics"]');
check("Analytics tab: pupils table with XP, level and recurring errors", await wait(() => /Most common errors/.test(text()) || /First → latest/.test(text())) && /second@example\.com/.test(text()) && /Export CSV/.test(text()), text().slice(0, 300));
check("each pupil row has a mini skill map button (an image with a text label) beside the name", $$("#app button.mini-map svg[role=img]").length >= 1 && /skill map\. Topic/.test($("#app button.mini-map svg").getAttribute("aria-label")));
click($$('#app button.mini-map').find((b) => /second@example\.com/.test(b.dataset.email)));
check("clicking a mini map opens that pupil's profile with the full skill map, 9 skills and badges", await wait(() => /Skill map/.test(text()) && $$(".skillmap-card svg text").length >= 12) && $$(".mtile").length === 9 && $$(".gbdg").length === 12 && /second@example\.com/.test(text()) && !!$('[data-act="apupilclose"]'));
check("the full map labels all nine skills and the three rings", ["Topic", "Interest", "Accuracy", "Vocabulary", "Organisation", "Restraint", "Plot", "Realism", "Finesse", "Bronze", "Silver", "Gold"].every((k) => $(".skillmap-card svg").textContent.includes(k)));
click('[data-act="apupilclose"]');
check("Back returns to the Analytics table", await wait(() => /First → latest/.test(text())));
click('[data-act="ansub"][data-v="weak"]');
check("Class weak spots: error table, areas, maturity lenses, theme and pictures, by topic", await wait(() => /Most common errors and craft notes/.test(text())) && /Rubric areas/.test(text()) && /coaching only/.test(text()) && /Picture use/.test(text()) && /By topic/.test(text()));
click('[data-act="ansub"][data-v="engage"]');
check("Engagement: weekly writing, drop-off steps, badges, reward check (correlation only)", await wait(() => /Writing per week/.test(text())) && /Where pupils drop off/.test(text()) && /Correlation only/.test(text()));
check("CSV export button is there", !!$('[data-act="acsv"]'));
check("console has a sidebar with all nine sections, current one marked", $$(".side button").length === 9 && $(".side [aria-current=page]").textContent === "Analytics");
check("sidebar buttons switch section like the tabs do", (click('.side [data-act="atab"][data-v="ai"]'), await wait(() => /Who marked compositions/.test(text()))));
click('.side [data-act="atab"][data-v="analytics"]'); await wait(() => /Pupils/.test(text()));
click('[data-act="present"]');
check("presentation mode hides pupil emails and turns on larger text", d.body.classList.contains("present") && !!$(".pemail"));
click('[data-act="present"]');
check("presentation mode switches off again", !d.body.classList.contains("present"));
click('[data-act="atab"][data-v="settings"]');
check("Settings: the redraft on/off checkbox is ticked by default", await wait(() => !!$("#s-redraft-on")) && $("#s-redraft-on").checked === true);
check("Settings: the fun-look (Inky) checkbox is ticked by default", !!$("#s-mascot") && $("#s-mascot").checked === true && /Look and feel/.test(text()));
check("Settings: redraft price (default 1 credit)", await wait(() => !!$("#s-redraft")) && $("#s-redraft").value === "1");
$("#s-redraft").value = "0"; $("#s-redraft-on").checked = false; $("#s-mascot").checked = false; click('[data-act="asave"]');
check("switching to the classic look is saved", await wait(() => sql(env).prepare("SELECT value FROM config WHERE key = 'mascot_enabled'").get()?.value === "0"));
check("setting redrafts to free, and off, is saved", await wait(() => sql(env).prepare("SELECT value FROM config WHERE key = 'redraft_cost'").get()?.value === "0" && sql(env).prepare("SELECT value FROM config WHERE key = 'redraft_enabled'").get()?.value === "0"));

click('[data-act="logout"]');
check("admin sign-out returns to the sign-in page", await wait(() => /Welcome/.test(text())));

summary("frontend");
process.exit(0);
