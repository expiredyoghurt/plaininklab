import { check, summary, makeEnv, call, sql, signup, fastSleep, quietAi } from "./_sqlite.mjs";
import { makeFetch, ESSAY_TEXT, ocrReply, gradeReply } from "./_fixtures.mjs";
import { __resetGeminiMissingForTests } from "../src/ai.js";
import { advanceSubmission, runScheduled, sweepImages, __resetAiHealthForTests, __resetAiStatsForTests } from "../src/index.js";
import fs from "node:fs";
import { GRADING_PROMPT } from "../src/prompts.js";
import { GRADE_SYSTEM } from "../src/grading.js";

fastSleep(); quietAi();
const state = { mode: "ok" };
globalThis.fetch = makeFetch(state);
const USERNAME_OK = /^[a-z0-9][a-z0-9._-]{2,19}$/;
const fresh = (extra, config) => { __resetAiHealthForTests(); __resetAiStatsForTests(); state.mode = "ok"; state.failProviders = null; state.grade = null; state.ocr = null; state.essayWords = 430; state.modelDown = false; return makeEnv({ GROQ_API_KEY: "g", GEMINI_API_KEY: "m", ...(extra || {}) }, config); };
const bal = async (env, tok) => (await call(env, "/api/me", { token: tok })).data.credits;
const TOPIC = "seed-courage";
const drive = async (env, tok, id, max = 8) => { let r; for (let i = 0; i < max; i++) { r = (await call(env, `/api/submissions/${id}/advance`, { method: "POST", token: tok })).data; if (["complete", "failed", "needs_review"].includes(r.status)) break; } return r; };
const typed = async (env, tok, over) => (await call(env, "/api/submissions", { method: "POST", token: tok, body: { topicId: TOPIC, pictureUsed: 1, inputType: "typed", text: ESSAY_TEXT, ...(over || {}) } })).data;

// ===== page + security headers =====
{
  const env = fresh();
  const r = await call(env, "/");
  check("page served with CSP + no-frame headers", r.status === 200 && /frame-ancestors 'none'/.test(r.headers.get("content-security-policy")) && r.headers.get("x-frame-options") === "DENY");
  check("unknown path 404", (await call(env, "/nope")).status === 404);
  check("API needs sign-in", (await call(env, "/api/topics")).status === 401);
}

// ===== sign-up / login =====
{
  const env = fresh();
  const s = await signup(env, "Parent@Example.com", { username: "  Parent_One  " });
  check("signup works and gives the free credit", s.status === 200 && s.data.credits === 1 && s.data.token, s.data);
  check("username stored lowercase, trimmed", !!sql(env).prepare("SELECT 1 FROM users WHERE username = 'parent_one'").get());
  check("password is hashed (pbkdf2)", /^pbkdf2:100000:/.test(sql(env).prepare("SELECT pw_hash FROM users").get().pw_hash) && !sql(env).prepare("SELECT pw_hash FROM users").get().pw_hash.includes("password123"));
  check("the pupil lands in the class whose code they used", sql(env).prepare("SELECT class_id FROM users").get().class_id === "11111111-1111-4111-8111-111111111111");
  check("duplicate username -> 409", (await signup(env, "x@y.sg", { username: "PARENT_ONE" })).status === 409);
  check("consent required", (await signup(env, "a@b.sg", { consent: false })).status === 400);
  check("short password rejected", (await signup(env, "c@d.sg", { password: "short" })).status === 400);
  check("bad username rejected (spaces, too short, symbols)", (await signup(env, "zzz", { username: "a b c" })).status === 400 && (await signup(env, "zzz", { username: "ab" })).status === 400 && (await signup(env, "zzz", { username: "bad@name" })).status === 400);
  const noCode = await call(env, "/api/signup", { method: "POST", body: { username: "nocode1", password: "password123", consent: true } });
  check("sign-up WITHOUT a class code is blocked", noCode.status === 403 && /class code/i.test(noCode.data.error) && !sql(env).prepare("SELECT 1 FROM users WHERE username = 'nocode1'").get());
  check("sign-up with a wrong class code is blocked", (await signup(env, "wrong1", { classCode: "ZZZZZZ" })).status === 403);
  check("the class code is forgiving about case and spaces/dashes", (await signup(env, "forgive1", { classCode: " test-23 " })).status === 200);
  sql(env).prepare("UPDATE classes SET archived = 1").run();
  { const lr = await signup(env, "late1"); check("an archived class's code stops working", lr.status === 403, lr); }
  sql(env).prepare("UPDATE classes SET archived = 0").run();
  const l = await call(env, "/api/login", { method: "POST", body: { username: "PARENT_ONE", password: "password123" } });
  check("login by username (case-insensitive)", l.status === 200 && l.data.credits === 1);
  check("email sign-in no longer exists", (await call(env, "/api/login", { method: "POST", body: { email: "parent@example.com", password: "password123" } })).status === 403);
  check("wrong password -> 403, same message as unknown username", (await call(env, "/api/login", { method: "POST", body: { username: "parent_one", password: "xxxxxxxx" } })).data.error === (await call(env, "/api/login", { method: "POST", body: { username: "ghost", password: "xxxxxxxx" } })).data.error);
  for (let i = 0; i < 12; i++) await call(env, "/api/login", { method: "POST", body: { username: "brute", password: "x" + i }, ip: "9.9.9.9" });
  check("sign-in rate limited after repeated failures", (await call(env, "/api/login", { method: "POST", body: { username: "brute", password: "again" }, ip: "9.9.9.9" })).status === 429);
  for (let i = 0; i < 16; i++) await call(env, "/api/signup", { method: "POST", body: { username: "guess" + i, classCode: "AAAA" + (10 + i), password: "password123", consent: true }, ip: "8.8.8.8" });
  check("guessing class codes is rate limited", (await call(env, "/api/signup", { method: "POST", body: { username: "guessx", classCode: "TEST23", password: "password123", consent: true }, ip: "8.8.8.8" })).status === 429);
  check("logout kills the session", (await call(env, "/api/logout", { method: "POST", token: l.data.token })).status === 200 && (await call(env, "/api/me", { token: l.data.token })).status === 401);
}
{
  const env = fresh({}, { signup_bonus: "3" });
  const s = await signup(env, "x@y.sg");
  check("signup bonus is configurable", s.data.credits === 3);
}

// ===== typed pipeline end to end =====
{
  const env = fresh();
  const tok = (await signup(env, "mum@example.com")).data.token;
  const topics = await call(env, "/api/topics", { token: tok });
  check("5 seeded topics with 3 pictures each", topics.data.topics.length === 5 && topics.data.topics.every((t) => t.pictures.length === 3));
  const c = await typed(env, tok);
  check("composition created", c.status === "uploaded" && c.wordCount > 250, c);
  const start = await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  check("start reserves a credit", start.data.status === "queued" && start.data.credits === 0, start.data);
  const r = await drive(env, tok, c.id);
  check("pipeline reaches complete", r.status === "complete", r);
  const d = (await call(env, `/api/submissions/${c.id}`, { token: tok })).data.submission;
  check("scores computed: 14 + 13 = 27", d.result.total === 27 && d.result.content.score === 14 && d.result.language.score === 13, d.result);
  check("model essay stored with vocab", d.modelEssayState === "ready" && d.modelEssay.vocab_bank.length >= 10 && d.modelEssay.word_count > 400);
  check("log items all point at real text", d.result.grade.log.length === 2 && d.result.grade.log.every((x) => d.paragraphs[x.paragraph_index - 1].includes(x.quote)));
  check("maturity section is stored and served (only quotes found in the text), marks untouched", d.result.grade.maturity && d.result.grade.maturity.examples.length === 2 && d.result.grade.maturity.examples.every((x) => d.paragraphs[x.paragraph_index - 1].includes(x.quote)) && d.result.total === 27);
  check("the model-essay request is told the maturity finding", /Habit to model/.test(state.calls.find((x) => x.stage === "model").body));
  check("owner never sees admin-only fields", d.markedBy === undefined && d.warnings === undefined && d.result.grade.warnings === undefined);
  check("AI saw the picture text and numbered paragraphs, not the user's email", state.calls.filter((x) => x.stage === "grade").every((x) => /\[P1\]/.test(x.body) && /A girl in a school uniform/.test(x.body) && !/mum@example/.test(x.body)));
  check("only the grade system prompt, with the owner's text, was sent", state.calls.find((x) => x.stage === "grade").body.includes("Official PSLE Continuous Writing Rubric"));
  check("credit stays spent after success", (await bal(env, tok)) === 0);
  check("history lists it with the score", (await call(env, "/api/submissions", { token: tok })).data.submissions[0].total === 27);
  const adm = sql(env).prepare("SELECT marked_by, prompt_version, warnings FROM submissions").get();
  check("admin-only columns recorded", adm.marked_by === "groq" || adm.marked_by === "gemini", adm);
  check("start again is a no-op (no second charge)", (await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok })).data.status === "complete" && (await bal(env, tok)) === 0);
  // another user cannot see or touch it
  const other = (await signup(env, "stranger@example.com")).data.token;
  check("another account gets 404", (await call(env, `/api/submissions/${c.id}`, { token: other })).status === 404 && (await call(env, `/api/submissions/${c.id}`, { method: "DELETE", token: other })).status === 404);
  // retry-model not offered when the essay exists
  check("retry-model refused when essay exists", (await call(env, `/api/submissions/${c.id}/retry-model`, { method: "POST", token: tok })).status === 400);
  // concern
  check("concern saved", (await call(env, `/api/submissions/${c.id}/concern`, { method: "POST", token: tok, body: { message: "I think the tense mark is wrong" } })).status === 200 && sql(env).prepare("SELECT COUNT(*) n FROM concerns").get().n === 1);
}

// ===== credits =====
{
  const env = fresh({}, { signup_bonus: "0" });
  const tok = (await signup(env, "poor@example.com")).data.token;
  const c = await typed(env, tok);
  const r = await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  check("no credit -> 402 and nothing queued", r.status === 402 && r.data.needCredit && sql(env).prepare("SELECT status FROM submissions").get().status === "uploaded");
  const uid = sql(env).prepare("SELECT id FROM users").get().id;
  sql(env).prepare("INSERT INTO credit_ledger (id,user_id,delta,reason,idempotency_key,created_at) VALUES ('l1',?,1,'admin_adjust','k1',1)").run(uid);
  const [a, b] = await Promise.all([call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok }), call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok })]);
  check("double-tap start charges once", (await bal(env, tok)) === 0 && sql(env).prepare("SELECT COUNT(*) n FROM credit_ledger WHERE reason='reserve'").get().n === 1, [a.status, b.status]);
  const c2 = await typed(env, tok);
  check("with 0 balance a second start is refused", (await call(env, `/api/submissions/${c2.id}/start`, { method: "POST", token: tok })).status === 402);
  // delete before marking refunds exactly once
  await call(env, `/api/submissions/${c.id}`, { method: "DELETE", token: tok });
  check("deleting before it is graded refunds once", (await bal(env, tok)) === 1);
  check("deleted composition is gone", sql(env).prepare("SELECT COUNT(*) n FROM submissions WHERE id=?").get(c.id).n === 0);
}

// ===== failure -> retries -> refund =====
{
  const env = fresh();
  const tok = (await signup(env, "fail@example.com")).data.token;
  const c = await typed(env, tok);
  await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  state.mode = "down";
  const r1 = await call(env, `/api/submissions/${c.id}/advance`, { method: "POST", token: tok });
  check("AI down: stage stays pending, no fake mark", r1.data.status === "grading" && r1.data.retry === true && sql(env).prepare("SELECT total_score FROM submissions").get().total_score === null, r1.data);
  const r2 = await drive(env, tok, c.id, 5);
  check("after 3 failed tries it is failed", r2.status === "failed", r2);
  check("failed marking refunded exactly once", (await bal(env, tok)) === 1 && sql(env).prepare("SELECT COUNT(*) n FROM credit_ledger WHERE reason='refund'").get().n === 1);
  // admin retry is free for the user and cannot refund twice
  state.mode = "ok";
  const at = (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "x" } }));
  check("admin login refused (500) while the admin_user and admin_password secrets are missing", at.status === 500 && /admin_user and admin_password/.test(at.data.error));
  env.admin_user = "teacher_admin"; env.admin_password = "secretpw1";
  const adm = (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "secretpw1" } })).data.token;
  check("admin login works from the two Worker secrets and stores no password in the database", !!adm && !sql(env).prepare("SELECT value FROM config WHERE key='admin_password'").get());
  check("the user name is not case-sensitive and ignores stray spaces", !!(await call(env, "/api/admin/login", { method: "POST", body: { username: "  Teacher_Admin ", password: "secretpw1" } })).data.token);
  check("only one of the two secrets set still refuses sign-in", (delete env.admin_user, (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "secretpw1" } })).status === 500));
  env.admin_user = "teacher_admin";
  sql(env).prepare("INSERT INTO config (key,value) VALUES ('admin_password','oldpw123')").run();
  check("an old admin_password left in the database cannot be used to sign in", (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "oldpw123" } })).status === 403);
  check("the old built-in user name no longer works", (await call(env, "/api/admin/login", { method: "POST", body: { username: "palpatine", password: "secretpw1" } })).status === 403);
  check("wrong admin username refused", (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher", password: "secretpw1" } })).status === 403);
  const retry = await call(env, `/api/admin/submissions/${c.id}/retry`, { method: "POST", token: adm });
  const fin = await drive(env, tok, c.id);
  check("admin retry completes the composition", fin.status === "complete" && (await bal(env, tok)) === 1, [retry.data, fin]);
  check("user token cannot reach admin API", (await call(env, "/api/admin/overview", { token: tok })).status === 403);
  const ov = await call(env, "/api/admin/overview", { token: adm });
  check("admin overview", ov.status === 200 && ov.data.users === 1 && ov.data.submissions.complete === 1, ov.data);
}

// ===== provider fallback: first provider down, next one marks =====
{
  const env = fresh();
  const tok = (await signup(env, "fb@example.com")).data.token;
  state.failProviders = ["gemini"];
  const c = await typed(env, tok);
  await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  const r = await drive(env, tok, c.id);
  check("Gemini failing falls through to Groq and still completes", r.status === "complete" && sql(env).prepare("SELECT marked_by FROM submissions").get().marked_by === "groq");
}

// ===== malformed first reply -> next provider =====
{
  const env = fresh();
  const tok = (await signup(env, "mal@example.com")).data.token;
  let n = 0;
  state.grade = () => (n++ === 0 ? { nonsense: true } : gradeReply());
  const c = await typed(env, tok);
  await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  const r = await drive(env, tok, c.id);
  check("wrong-shape reply rejected, next provider's good reply used", r.status === "complete" && n >= 2, n);
}

// ===== an AI reply with no maturity section still marks normally =====
{
  const env = fresh();
  const tok = (await signup(env, "nomat@example.com")).data.token;
  state.grade = () => { const g = gradeReply(); delete g.maturity; return g; };
  const c = await typed(env, tok);
  await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  const r = await drive(env, tok, c.id);
  const d = (await call(env, `/api/submissions/${c.id}`, { token: tok })).data.submission;
  check("missing maturity is optional: complete, same marks, maturity null", r.status === "complete" && d.result.total === 27 && d.result.grade.maturity === null, d.result);
  state.grade = undefined;
}

// ===== model essay failure still delivers the grade =====
{
  const env = fresh();
  const tok = (await signup(env, "me@example.com")).data.token;
  state.modelDown = true;
  const c = await typed(env, tok);
  await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  const r = await drive(env, tok, c.id, 6);
  const d = (await call(env, `/api/submissions/${c.id}`, { token: tok })).data.submission;
  check("grade delivered even though the model essay failed", r.status === "complete" && d.result.total === 27 && d.modelEssayState === "unavailable" && (await bal(env, tok)) === 0, [r, d.modelEssayState]);
  state.modelDown = false;
  const again = await call(env, `/api/submissions/${c.id}/retry-model`, { method: "POST", token: tok });
  const d2 = (await call(env, `/api/submissions/${c.id}`, { token: tok })).data.submission;
  check("pupil can retry the model essay (no extra credit)", d2.modelEssayState === "ready" && (await bal(env, tok)) === 0, [again.data, d2.modelEssayState]);
}

// ===== lock: two callers never run the same stage =====
{
  const env = fresh();
  const tok = (await signup(env, "lock@example.com")).data.token;
  const c = await typed(env, tok);
  await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  const before = state.calls.filter((k) => k.stage === "grade").length;
  const [x, y] = await Promise.all([advanceSubmission(env, c.id), advanceSubmission(env, c.id)]);
  const gradeCalls = state.calls.filter((k) => k.stage === "grade").length - before;
  check("concurrent advance: one runs, the other is told it is busy", (x.busy || y.busy) && gradeCalls === 1, [x, y, gradeCalls]);
}

// ===== handwritten flow =====
{
  const env = fresh();
  const tok = (await signup(env, "hw@example.com")).data.token;
  const mk = async () => (await call(env, "/api/submissions", { method: "POST", token: tok, body: { topicId: TOPIC, inputType: "handwritten", pages: 2 } })).data;
  const c = await mk();
  check("handwritten created, awaiting photos", c.status === "uploaded" && c.pages === 2);
  check("start refused until all photos are in", (await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok })).status === 400);
  check("bad file type refused", (await call(env, `/api/submissions/${c.id}/images/1`, { method: "PUT", token: tok, raw: Buffer.from("x"), mime: "text/html" })).status === 400);
  check("page 3 of 2 refused", (await call(env, `/api/submissions/${c.id}/images/3`, { method: "PUT", token: tok, raw: Buffer.from("x"), mime: "image/jpeg" })).status === 400);
  check("empty upload refused", (await call(env, `/api/submissions/${c.id}/images/1`, { method: "PUT", token: tok, raw: Buffer.alloc(0), mime: "image/jpeg" })).status === 400);
  const big = Buffer.alloc(9 * 1024 * 1024, 1);
  check("oversized photo refused (413)", (await call(env, `/api/submissions/${c.id}/images/1`, { method: "PUT", token: tok, raw: big, mime: "image/jpeg" })).status === 413);
  check("page 1 uploaded", (await call(env, `/api/submissions/${c.id}/images/1`, { method: "PUT", token: tok, raw: Buffer.from("fakejpeg1"), mime: "image/jpeg" })).status === 200);
  check("page 2 uploaded", (await call(env, `/api/submissions/${c.id}/images/2`, { method: "PUT", token: tok, raw: Buffer.from("fakejpeg2"), mime: "image/png" })).status === 200);
  check("photos stored in R2 with a 24h expiry", env._r2.size === 2 && sql(env).prepare("SELECT MIN(expires_at - created_at) d FROM submission_images").get().d === 24 * 3600 * 1000);
  const img = await call(env, `/api/submissions/${c.id}/image/1`, { token: tok });
  check("owner can view their photo", img.status === 200);
  const other = (await signup(env, "nosy@example.com")).data.token;
  check("others cannot view the photo", (await call(env, `/api/submissions/${c.id}/image/1`, { token: other })).status === 404);
  await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  const r = await drive(env, tok, c.id);
  const ocrCall = state.calls.find((k) => k.stage === "ocr");
  check("good OCR flows straight through to complete", r.status === "complete", r);
  check("OCR used Gemini (vision) and sent both pages", ocrCall && ocrCall.provider === "gemini" && (ocrCall.body.match(/inline_data/g) || []).length === 2);
  check("error-preserving OCR prompt was used", /Do NOT correct spelling/.test(ocrCall.body));
  check("photos still there until they expire", env._r2.size === 2);

  // poor legibility -> needs_review -> confirm
  const env2 = fresh();
  const t2 = (await signup(env2, "hw2@example.com")).data.token;
  state.ocr = ocrReply({ legibility: "poor" });
  const c2 = (await call(env2, "/api/submissions", { method: "POST", token: t2, body: { topicId: TOPIC, inputType: "handwritten", pages: 1 } })).data;
  await call(env2, `/api/submissions/${c2.id}/images/1`, { method: "PUT", token: t2, raw: Buffer.from("zzz"), mime: "image/jpeg" });
  await call(env2, `/api/submissions/${c2.id}/start`, { method: "POST", token: t2 });
  const r2 = await drive(env2, t2, c2.id);
  check("poor handwriting stops at needs_review (no grade yet)", r2.status === "needs_review" && sql(env2).prepare("SELECT grade FROM submissions").get().grade === null, r2);
  check("advance does nothing while waiting for the pupil", (await call(env2, `/api/submissions/${c2.id}/advance`, { method: "POST", token: t2 })).data.status === "needs_review");
  const conf = await call(env2, `/api/submissions/${c2.id}/confirm-transcript`, { method: "POST", token: t2, body: { text: ESSAY_TEXT + " corrected" } });
  check("confirmed transcript moves to grading", conf.data.status === "grading");
  state.ocr = null;
  const r3 = await drive(env2, t2, c2.id);
  check("then completes", r3.status === "complete");
  // deleting removes the photo
  await call(env2, `/api/submissions/${c2.id}`, { method: "DELETE", token: t2 });
  check("deleting a composition removes its photos from R2", env2._r2.size === 0);
}
{
  const env = makeEnv({ GROQ_API_KEY: "g" }); // no Gemini key
  const tok = (await signup(env, "novision@example.com")).data.token;
  const r = await call(env, "/api/submissions", { method: "POST", token: tok, body: { topicId: TOPIC, inputType: "handwritten", pages: 1 } });
  check("handwriting refused politely when no vision key is set", r.status === 400 && /type/i.test(r.data.error));
  check("public config says so", (await call(env, "/api/public-config")).data.handwriting === false);
}

// ===== 24-hour photo deletion + scheduled job =====
{
  const env = fresh();
  const tok = (await signup(env, "cron@example.com")).data.token;
  const c = (await call(env, "/api/submissions", { method: "POST", token: tok, body: { topicId: TOPIC, inputType: "handwritten", pages: 1 } })).data;
  await call(env, `/api/submissions/${c.id}/images/1`, { method: "PUT", token: tok, raw: Buffer.from("abc"), mime: "image/jpeg" });
  check("fresh photo is not swept", (await sweepImages(env)) === 0 && env._r2.size === 1);
  sql(env).prepare("UPDATE submission_images SET expires_at = ?").run(Date.now() - 1000);
  const n = await sweepImages(env);
  check("expired photo deleted from R2 and marked", n === 1 && env._r2.size === 0 && sql(env).prepare("SELECT deleted_at FROM submission_images").get().deleted_at > 0);
  env._r2.set("uploads/orphan/1", { buf: Buffer.from("o"), uploaded: new Date(Date.now() - 30 * 3600 * 1000) });
  env._r2.set("uploads/recent/1", { buf: Buffer.from("o"), uploaded: new Date() });
  await sweepImages(env);
  check("orphan object older than the limit is removed, recent one kept", !env._r2.has("uploads/orphan/1") && env._r2.has("uploads/recent/1"));
}
{
  const env = fresh();
  const tok = (await signup(env, "rescue@example.com")).data.token;
  const c = await typed(env, tok);
  await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: tok });
  sql(env).prepare("UPDATE submissions SET updated_at = ?").run(Date.now() - 10 * 60000); // page closed 10 minutes ago
  const out = await runScheduled(env);
  const row = sql(env).prepare("SELECT status, total_score, model_essay FROM submissions").get();
  check("scheduled job finishes a marking the pupil walked away from (grade AND model essay in one run)", out.rescued === 1 && row.status === "complete" && row.total_score === 27 && row.model_essay !== null, [out, row.status]);
  const env2 = fresh();
  const t2 = (await signup(env2, "old@example.com")).data.token;
  const c2 = await typed(env2, t2);
  await call(env2, `/api/submissions/${c2.id}/start`, { method: "POST", token: t2 });
  sql(env2).prepare("UPDATE submissions SET updated_at = ?, tries = 1").run(Date.now() - 30 * 3600 * 1000);
  state.mode = "down";
  const o2 = await runScheduled(env2);
  check("a marking stuck for over a day is failed and refunded once", o2.failedOld === 1 && sql(env2).prepare("SELECT status FROM submissions").get().status === "failed" && (await bal(env2, t2)) === 1);
  state.mode = "ok";
}

// ===== no buying of credits, anywhere =====
{
  const env = fresh();
  const tok = (await signup(env, "nobuy@example.com")).data.token;
  const me = (await call(env, "/api/me", { token: tok })).data;
  check("/api/me has no payment or pack fields", me.payments === undefined && me.packs === undefined);
  check("public config has no payment field", (await call(env, "/api/public-config")).data.payments === undefined);
  check("checkout route is gone", (await call(env, "/api/checkout", { method: "POST", token: tok, body: { packId: "p5" } })).status === 404);
  check("payment webhook route is gone", (await call(env, "/api/stripe/webhook", { method: "POST", token: tok, body: {} })).status === 404);
  const dbTables = sql(env).prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  check("no purchases table in the schema", !dbTables.includes("purchases"));
  const src = ["../src/index.js", "../src/ai.js", "../src/grading.js", "../web/page.html", "../schema.sql", "../wrangler.toml", "../README.md"].map((f) => fs.readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
  const hits = (src.match(/stripe|checkout|purchase|credit[ -]packs?|\bbuy(ing)?\b|payments?\b|price_data/gi) || []);
  check("no payment words left in code, page, schema, config or README (except 'no buying' notes)", hits.every((h) => /^buy(ing)?$/i.test(h) || /^payments?$/i.test(h)) && !/stripe|checkout|purchase|price_data/i.test(src), hits);
  env.admin_user = "teacher_admin"; env.admin_password = "adminpass1";
  const adm = (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "adminpass1" } })).data.token;
  const ov = (await call(env, "/api/admin/overview", { token: adm })).data;
  check("admin overview has no purchase/payment info", ov.credits.purchased === undefined && ov.payments === undefined);
  const st = (await call(env, "/api/admin/settings", { token: adm })).data;
  check("admin settings have no packs or payment info", st.creditPacks === undefined && st.stripeConfigured === undefined);
  const uid = sql(env).prepare("SELECT id FROM users").get().id;
  await call(env, `/api/admin/users/${uid}/credits`, { method: "POST", token: adm, body: { delta: 2 } });
  check("credits still come from the sign-up bonus and the teacher", (await bal(env, tok)) === 3);
}

// ===== external AI prompt + teacher-entered marking =====
{
  const env = fresh({ admin_user: "teacher_admin", admin_password: "adminpass1" });
  const tok = (await signup(env, "pupil@example.com")).data.token;
  const other = (await signup(env, "other@example.com")).data.token;
  const adm = (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "adminpass1" } })).data.token;
  check("external prompt needs the teacher login", (await call(env, "/api/admin/external-prompt", { token: tok })).status === 403 && (await call(env, "/api/admin/external-prompt")).status === 401);
  const gp = (await call(env, "/api/admin/external-prompt", { token: adm })).data;
  check("prompt = the owner's grading prompt word for word + the school rules", gp.prompt.startsWith(GRADING_PROMPT) && /School Marking Rules/.test(gp.prompt));
  check("rules mirror the app's caps (150 / 250 by default)", /Under 150 words/.test(gp.prompt) && /150 to 249 words/.test(gp.prompt) && gp.hardCapWords === 150);
  check("rules say: band ranges, total = sum, picture/trap caps, exact quotes, FINAL MARKS line", /Band 5 = 16-18/.test(gp.prompt) && /Total Score = Content/.test(gp.prompt) && /Picture Integration is Missing/.test(gp.prompt) && /Relevance Trap/.test(gp.prompt) && /EXACTLY/.test(gp.prompt) && /FINAL MARKS: Content XX\/18/.test(gp.prompt));
  check("blank composition form is offered for work outside the app", /\[P1\]/.test(gp.blankInput) && /COMPOSITION TOPIC/.test(gp.blankInput));
  await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { grading: { hardCapWords: 100, softCapWords: 200 } } });
  const gp2 = (await call(env, "/api/admin/external-prompt", { token: adm })).data;
  check("changing the marking rules in Settings changes the external prompt", /Under 100 words/.test(gp2.prompt) && /100 to 199 words/.test(gp2.prompt));
  await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { grading: { hardCapWords: 150, softCapWords: 250 } } });

  const c = await typed(env, tok);
  const forC = await call(env, `/api/admin/submissions/${c.id}/external-prompt`, { token: adm });
  check("per-composition prompt has the topic, pictures, word count and numbered paragraphs", forC.status === 200 && /Being Courageous/.test(forC.data.prompt) && /A girl in a school uniform/.test(forC.data.prompt) && /\[P1\] Paragraph 1/.test(forC.data.prompt) && /Picture 1/.test(forC.data.prompt) && /STUDENT'S COMPOSITION \(\d+ words/.test(forC.data.prompt));
  check("per-composition prompt contains no email or account id", !/pupil@example/.test(forC.data.prompt) && !new RegExp(sql(env).prepare("SELECT id FROM users WHERE username = ?").get("pupil").id).test(forC.data.prompt));
  check("pupils cannot fetch the prompt", (await call(env, `/api/admin/submissions/${c.id}/external-prompt`, { token: tok })).status === 403);
  const hw = (await call(env, "/api/submissions", { method: "POST", token: tok, body: { topicId: TOPIC, inputType: "handwritten", pages: 1 } })).data;
  check("no prompt for handwriting that has not been read yet", (await call(env, `/api/admin/submissions/${hw.id}/external-prompt`, { token: adm })).status === 400);

  const post = (body, id) => call(env, `/api/admin/submissions/${id || c.id}/external-marking`, { method: "POST", token: adm, body });
  check("too-short marking refused", (await post({ text: "ok" })).status === 400);
  check("bad score refused", (await post({ text: "A proper marking with several lines.\nSecond line here.", total: 40 })).status === 400);
  check("scores that do not add up refused", (await post({ text: "A proper marking with several lines.\nSecond line here.", total: 30, content: 10, language: 10 })).status === 400);
  const MARK = "## 1. Score Overview\n- **Total Score:** 28 / 36\n- Content 15 / 18\n\nGood story with <script>alert(1)</script> inside.\nFINAL MARKS: Content 15/18 (Band 4) | Language & Organisation 13/18 (Band 4) | Total 28/36";
  const saved = await post({ source: "ChatGPT", text: MARK, content: 15, language: 13, share: false });
  const row = sql(env).prepare("SELECT ext_source, ext_total, ext_content, ext_shared FROM submissions WHERE id = ?").get(c.id);
  check("marking saved; total worked out from Content + Language; hidden by default when share is off", saved.status === 200 && row.ext_source === "ChatGPT" && row.ext_total === 28 && row.ext_shared === 0, row);
  check("pupil cannot see it while it is not shared", (await call(env, `/api/submissions/${c.id}`, { token: tok })).data.submission.externalMarking === undefined && (await call(env, "/api/submissions", { token: tok })).data.submissions.find((x) => x.id === c.id).externalMarking === false);
  check("teacher sees it with the shared flag", (await call(env, `/api/admin/submissions/${c.id}`, { token: adm })).data.submission.externalMarking.shared === false);
  await post({ source: "ChatGPT", text: MARK, content: 15, language: 13, share: true });
  const seen = (await call(env, `/api/submissions/${c.id}`, { token: tok })).data.submission.externalMarking;
  check("once shared the pupil sees source, scores and text", seen && seen.source === "ChatGPT" && seen.total === 28 && seen.content === 15 && /FINAL MARKS/.test(seen.text) && seen.shared === undefined);
  check("pupil's history flags it", (await call(env, "/api/submissions", { token: tok })).data.submissions.find((x) => x.id === c.id).externalMarking === true);
  check("another account cannot see it", (await call(env, `/api/submissions/${c.id}`, { token: other })).status === 404);
  const blank = await post({ text: "Marking text that is long enough to save without any source named." });
  check("source defaults to 'External AI' and empty scores are allowed", blank.status === 200 && sql(env).prepare("SELECT ext_source, ext_total FROM submissions WHERE id = ?").get(c.id).ext_source === "External AI");
  check("it works on a composition the app never marked (e.g. AI was down)", (await post({ text: "Marking text that is long enough to save without any source named." }, hw.id)).status === 200);
  check("external marking costs no credit", (await bal(env, tok)) === 1);
  check("teacher can remove it", (await call(env, `/api/admin/submissions/${c.id}/external-marking`, { method: "DELETE", token: adm })).status === 200 && (await call(env, `/api/submissions/${c.id}`, { token: tok })).data.submission.externalMarking === undefined);
  check("pupils cannot write external marking", (await call(env, `/api/admin/submissions/${c.id}/external-marking`, { method: "POST", token: tok, body: { text: "I give myself full marks please." } })).status === 403);
}

// ===== external AI marking registered as the official result =====
{
  const env = fresh({ admin_user: "teacher_admin", admin_password: "adminpass1" });
  const tok = (await signup(env, "ext@example.com")).data.token;
  const adm = (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "adminpass1" } })).data.token;
  const c = await typed(env, tok);
  const jp = (await call(env, `/api/admin/submissions/${c.id}/external-prompt`, { token: adm })).data.jsonPrompt;
  check("JSON prompt = the app's own grading contract + the composition", /Return ONLY one JSON object/.test(jp) && /Being Courageous/.test(jp) && /\[P1\] Paragraph 1/.test(jp) && !/FINAL MARKS/.test(jp));
  const reg = (id, body, token) => call(env, `/api/admin/submissions/${id}/external-grade`, { method: "POST", token: token || adm, body });
  check("pupils cannot register a marking", (await reg(c.id, { json: JSON.stringify(gradeReply()) }, tok)).status === 403);
  check("garbage is refused with a helpful message", (await reg(c.id, { json: "FINAL MARKS: Content 15/18 and some more words to pass the length check ok" })).status === 400);
  const before = (await call(env, "/api/progress", { token: tok })).data;
  const ext = gradeReply();
  const r1 = await reg(c.id, { source: "ChatGPT", json: "Here is the marking:\n```json\n" + JSON.stringify(ext) + "\n```\nHope that helps!" });
  check("a fenced JSON reply is accepted and registered", r1.status === 200 && r1.data.submission.result && r1.data.submission.markedBy === "external:ChatGPT", r1.data);
  const pup = (await call(env, `/api/submissions/${c.id}`, { token: tok })).data.submission;
  check("the pupil sees the SAME result shape as an internal marking", pup.result.grade.areas && pup.result.grade.log && pup.result.total === pup.result.content.score + pup.result.language.score && pup.markedBy === undefined && pup.status === "complete" && pup.modelEssayState === "ready", pup.status);
  const row = sql(env).prepare("SELECT marked_by, total_score, completed_at FROM submissions WHERE id = ?").get(c.id);
  check("stored as the official marking (marked_by, total, completed_at)", row.marked_by === "external:ChatGPT" && row.total_score === pup.result.total && row.completed_at > 0);
  const after = (await call(env, "/api/progress", { token: tok })).data;
  check("it counts towards XP, the composition count and the skill map", after.xp.xp > before.xp.xp && after.counts.compositions === before.counts.compositions + 1 && after.mastery.length === 9, after.xp);
  const an = (await call(env, "/api/admin/analytics", { token: adm }));
  check("teacher analytics include it", an.status === 200 && JSON.stringify(an.data).length > 20);
  const bad = gradeReply({ content: { score: 18, band: 5 } });
  const r2 = await reg(c.id, { source: "Claude", json: JSON.stringify(bad) });
  check("a second registration replaces the marking and keeps the model essay", r2.status === 200 && r2.data.submission.markedBy === "external:Claude" && r2.data.submission.modelEssay);
  const short = await typed(env, tok);
  const r3 = await reg(short.id, { source: "Gemini", json: JSON.stringify(gradeReply({ content: { score: 18, band: 5 } })) });
  check("guard-rails still apply to external markings (clamped scores, total recomputed)", r3.status === 200 && r3.data.submission.result.total === r3.data.submission.result.content.score + r3.data.submission.result.language.score);
  const hw = (await call(env, "/api/submissions", { method: "POST", token: tok, body: { topicId: TOPIC, inputType: "handwritten", pages: 1 } })).data;
  check("no marking can be registered before the handwriting has been read", (await reg(hw.id, { json: JSON.stringify(ext) })).status === 400);
}

// ===== admin tools =====
{
  const env = fresh({ admin_user: "teacher_admin", admin_password: "adminpass1" });
  const adm = (await call(env, "/api/admin/login", { method: "POST", body: { username: "Teacher_Admin", password: "adminpass1" } })).data.token;
  const u = (await signup(env, "kid@example.com")).data;
  const uid = sql(env).prepare("SELECT id FROM users").get().id;
  const g = await call(env, `/api/admin/users/${uid}/credits`, { method: "POST", token: adm, body: { delta: 4, note: "goodwill" } });
  check("admin grants credits", g.data.credits === 5);
  const list = await call(env, "/api/admin/users?q=kid", { token: adm });
  check("admin user search shows balance", list.data.users[0].credits === 5);
  await call(env, `/api/admin/users/${uid}/password`, { method: "POST", token: adm, body: { password: "brandnewpw1" } });
  check("admin can reset a password", (await call(env, "/api/login", { method: "POST", body: { username: "kid", password: "brandnewpw1" } })).status === 200);
  const add = await call(env, "/api/admin/topics", { method: "POST", token: adm, body: { title: "A Surprise", pictures: [{ description: "A box on a doorstep." }] } });
  check("admin adds a topic", add.status === 200 && (await call(env, "/api/topics", { token: u.token })).data.topics.some((t) => t.title === "A Surprise"));
  await call(env, `/api/admin/topics/${add.data.id}`, { method: "DELETE", token: adm });
  check("admin switches a topic off", !(await call(env, "/api/topics", { token: u.token })).data.topics.some((t) => t.title === "A Surprise"));
  check("topic needs a picture description", (await call(env, "/api/admin/topics", { method: "POST", token: adm, body: { title: "x", pictures: [] } })).status === 400);
  const st = await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { signupBonus: 2, ai: { geminiModel: "gemini-2.5-pro", allowed: ["gemini", "groq"] }, grading: { hardCapWords: 100 } } });
  const rd = (await call(env, "/api/admin/settings", { token: adm })).data;
  check("settings saved", st.status === 200 && rd.signupBonus === 2 && rd.ai.geminiModel === "gemini-2.5-pro" && rd.ai.allowed.length === 2 && rd.grading.hardCapWords === 100);
  check("OpenRouter paid models refused", (await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { ai: { openRouterModel: "openai/gpt-5" } } })).status === 400);
  check("cannot switch every provider off", (await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { ai: { allowed: [] } } })).status === 400);
  const c = await typed(env, u.token);
  await call(env, `/api/submissions/${c.id}/start`, { method: "POST", token: u.token });
  await drive(env, u.token, c.id);
  const sub = await call(env, `/api/admin/submissions/${c.id}`, { token: adm });
  check("admin sees marked-by and email", sub.data.submission.markedBy && sub.data.submission.username === "kid");
  check("gemini model setting reaches the API call", state.calls.some((k) => k.provider === "gemini" && /gemini-2\.5-pro/.test(k.url)));
  const h = await call(env, "/api/admin/ai-health", { token: adm });
  check("AI health reports usage", h.status === 200 && h.data.stats.windows.h24.total >= 1, h.data.stats);
  await call(env, `/api/submissions/${c.id}/concern`, { method: "POST", token: u.token, body: { message: "Please look at my score again." } });
  const cs = await call(env, "/api/admin/concerns", { token: adm });
  check("admin sees the concern", cs.data.concerns.length === 1);
  await call(env, `/api/admin/concerns/${cs.data.concerns[0].id}/resolve`, { method: "POST", token: adm });
  check("and can resolve it", (await call(env, "/api/admin/concerns", { token: adm })).data.concerns[0].resolved === true);
}

// ===== deleting the account removes everything =====
{
  const env = fresh();
  const tok = (await signup(env, "bye@example.com")).data.token;
  const c = (await call(env, "/api/submissions", { method: "POST", token: tok, body: { topicId: TOPIC, inputType: "handwritten", pages: 1 } })).data;
  await call(env, `/api/submissions/${c.id}/images/1`, { method: "PUT", token: tok, raw: Buffer.from("abc"), mime: "image/jpeg" });
  check("wrong password cannot delete the account", (await call(env, "/api/me", { method: "DELETE", token: tok, body: { password: "nope" } })).status === 403);
  const d = await call(env, "/api/me", { method: "DELETE", token: tok, body: { password: "password123" } });
  const left = ["users", "submissions", "submission_images", "credit_ledger", "concerns"].map((t) => sql(env).prepare(`SELECT COUNT(*) n FROM ${t}`).get().n);
  check("account deletion wipes user, compositions, photos and ledger", d.status === 200 && left.every((n) => n === 0) && env._r2.size === 0, left);
  check("session is dead afterwards", (await call(env, "/api/me", { token: tok })).status === 401);
}

// ===== input checks =====
{
  const env = fresh();
  const tok = (await signup(env, "in@example.com")).data.token;
  check("too-short typed text refused", (await typed(env, tok, { text: "just a few words" })).error !== undefined);
  check("no topic refused", (await call(env, "/api/submissions", { method: "POST", token: tok, body: { inputType: "typed", text: ESSAY_TEXT } })).status === 400);
  const own = await typed(env, tok, { topicId: null, customTopic: "A Rainy Day", customPictures: ["A child with an umbrella."] });
  check("own topic with own picture description accepted", own.status === "uploaded");
  const bad = await typed(env, tok, { topicId: "does-not-exist" });
  check("unknown topic refused", bad.error !== undefined);
}

// ===== topic pictures (teacher uploads the real pictures next to each description) =====
{
  const env = fresh({ admin_user: "teacher_admin", admin_password: "adminpass1" });
  const adm = (await call(env, "/api/admin/login", { method: "POST", body: { username: "Teacher_Admin", password: "adminpass1" } })).data.token;
  const u = (await signup(env, "pic@example.com")).data;
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);
  const up = (b, mime, token) => call(env, "/api/admin/topic-images", { method: "POST", token: token || adm, raw: b, mime });
  const one = await up(PNG, "image/png");
  check("teacher uploads a topic picture (stored under topics/, not uploads/)", one.status === 200 && /^[0-9a-f]{32}$/.test(one.data.id) && env._r2.has("topics/" + one.data.id));
  check("pupils cannot upload topic pictures", (await up(PNG, "image/png", u.token)).status === 403);
  check("only JPEG, PNG or WebP, and the bytes must match", (await up(Buffer.from("%PDF-1.4"), "application/pdf")).status === 400 && (await up(Buffer.from("not really a png"), "image/png")).status === 400 && (await up(Buffer.alloc(0), "image/png")).status === 400);
  check("over 3 MB is refused", (await up(Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]), "image/png")).status === 413);
  const add = await call(env, "/api/admin/topics", { method: "POST", token: adm, body: { title: "Pictures Topic", pictures: [{ description: "A girl on a stage.", image: one.data.id }, { description: "A boy on a slide.", image: "../../uploads/x" }, { description: "No picture for this one." }] } });
  const topic = (await call(env, "/api/topics", { token: u.token })).data.topics.find((t) => t.title === "Pictures Topic");
  check("the topic keeps each picture id beside its description; a bad id is dropped", add.status === 200 && topic.pictures[0].image === one.data.id && topic.pictures[0].description === "A girl on a stage." && topic.pictures[1].image === "" && topic.pictures[2].image === "");
  const got = await call(env, "/api/topic-images/" + one.data.id, { token: u.token });
  check("a signed-in pupil can load the picture (right type, no sniffing)", got.status === 200 && got.headers.get("content-type") === "image/png" && got.headers.get("x-content-type-options") === "nosniff");
  check("signed-out visitors cannot, and unknown pictures are 404", (await call(env, "/api/topic-images/" + one.data.id)).status === 401 && (await call(env, "/api/topic-images/" + "0".repeat(32), { token: u.token })).status === 404);
  check("the teacher can load it too (to show it in the console)", (await call(env, "/api/topic-images/" + one.data.id, { token: adm })).status === 200);
  // replace one picture, remove another: the old files go from storage
  const two = (await up(PNG, "image/png")).data.id;
  await call(env, `/api/admin/topics/${add.data.id}`, { method: "PUT", token: adm, body: { title: "Pictures Topic", pictures: [{ description: "A girl on a stage.", image: two }, { description: "A boy on a slide." }], active: true } });
  check("replacing or removing a picture deletes the old file", !env._r2.has("topics/" + one.data.id) && env._r2.has("topics/" + two));
  // clean-up: an upload nobody saved goes after a day; a saved picture stays however old it is
  const lost = (await up(PNG, "image/png")).data.id;
  env._r2.get("topics/" + lost).uploaded = new Date(Date.now() - 30 * 3600 * 1000); env._r2.get("topics/" + two).uploaded = new Date(Date.now() - 90 * 24 * 3600 * 1000);
  const fresh1 = (await up(PNG, "image/png")).data.id;
  await runScheduled(env);
  check("scheduled job removes unsaved old uploads only; saved and recent pictures stay", !env._r2.has("topics/" + lost) && env._r2.has("topics/" + two) && env._r2.has("topics/" + fresh1));
  check("handwriting photos' 24-hour sweep never touches topic pictures", env._r2.has("topics/" + two));
  // switching a topic off keeps its pictures (it can be switched back on)
  await call(env, `/api/admin/topics/${add.data.id}`, { method: "DELETE", token: adm });
  check("switching a topic off keeps its pictures", env._r2.has("topics/" + two));
}

// ===== v1.1: redrafts, XP / streak / badges / habit, and the teacher's Analytics =====
{
  const env = fresh({ admin_user: "teacher_admin", admin_password: "adminpass1" });
  const adm = (await call(env, "/api/admin/login", { method: "POST", body: { username: "Teacher_Admin", password: "adminpass1" } })).data.token;
  const u = (await signup(env, "game@example.com")).data;
  const other = (await signup(env, "other@example.com")).data;
  const give = (id, n) => call(env, `/api/admin/users/${id}/credits`, { method: "POST", token: adm, body: { delta: n } });
  const me = (tok) => call(env, "/api/me", { token: tok });
  await give((await me(u.token)).data.id, 6); await give((await me(other.token)).data.id, 3);
  const first = await typed(env, u.token);
  await call(env, `/api/submissions/${first.id}/start`, { method: "POST", token: u.token });
  check("first composition marks", (await drive(env, u.token, first.id)).status === "complete");
  const IMPROVED = ESSAY_TEXT.split("She did not know what to say").join("She had not known what to say").split("the crowded hall").join("the hall, packed shoulder to shoulder");

  let pr = (await call(env, "/api/progress", { token: u.token })).data;
  check("progress after one composition: 20 XP, First Draft is new, nine skills", pr.xp.xp === 20 && pr.lastGain.newBadges.includes("first_draft") && pr.mastery.length === 9 && pr.counts.compositions === 1, pr);
  check("progress is for pupils only", (await call(env, "/api/progress", { token: adm })).status !== 200 && (await call(env, "/api/progress")).status === 401);

  // redraft rules
  const same = await call(env, "/api/submissions", { method: "POST", token: u.token, body: { parentId: first.id, text: ESSAY_TEXT } });
  check("a redraft with nothing changed is refused", same.status === 400 && /Change something/.test(same.data.error), same.data);
  check("you cannot redraft someone else's composition", (await call(env, "/api/submissions", { method: "POST", token: other.token, body: { parentId: first.id, text: IMPROVED } })).status === 400);
  check("or an unknown one", (await call(env, "/api/submissions", { method: "POST", token: u.token, body: { parentId: "00000000-0000-4000-8000-000000000000", text: IMPROVED } })).status === 400);
  const before = await bal(env, u.token);
  const red = await call(env, "/api/submissions", { method: "POST", token: u.token, body: { parentId: first.id, text: IMPROVED, topicId: "something-else", inputType: "handwritten" } });
  check("a redraft keeps the topic and picture of the original, and is always typed", red.status === 200 && sql(env).prepare("SELECT topic_id, picture_used, input_type, parent_id FROM submissions WHERE id = ?").get(red.data.id).parent_id === first.id && sql(env).prepare("SELECT topic_id, input_type FROM submissions WHERE id = ?").get(red.data.id).topic_id === TOPIC && sql(env).prepare("SELECT input_type FROM submissions WHERE id = ?").get(red.data.id).input_type === "typed");
  await call(env, `/api/submissions/${red.data.id}/start`, { method: "POST", token: u.token });
  check("a redraft costs a credit by default", (await bal(env, u.token)) === before - 1);
  check("redraft marks", (await drive(env, u.token, red.data.id)).status === "complete");
  pr = (await call(env, "/api/progress", { token: u.token })).data;
  check("redraft XP = 30 + 5 per flagged error fixed (2 fixed)", pr.lastGain.redraft && pr.lastGain.fixed === 2 && pr.lastGain.xp === 40 && pr.xp.xp === 60, pr.lastGain);
  check("Redrafter badge unlocked by the redraft", pr.lastGain.newBadges.includes("redrafter") && pr.badges.find((b) => b.id === "redrafter").earned);
  const got = (await call(env, `/api/submissions/${red.data.id}`, { token: u.token })).data.submission;
  check("the redraft knows its parent and how many redrafts are left", got.parentId === first.id && got.redraftsLeft === 1);
  // depth cap
  const IMPROVED2 = IMPROVED.split("The rain fell on the school field while Mei Lin walked slowly.").join("Mei Lin walked.");
  const red2 = await call(env, "/api/submissions", { method: "POST", token: u.token, body: { parentId: red.data.id, text: IMPROVED2 } });
  await call(env, `/api/submissions/${red2.data.id}/start`, { method: "POST", token: u.token }); await drive(env, u.token, red2.data.id);
  const red3 = await call(env, "/api/submissions", { method: "POST", token: u.token, body: { parentId: red2.data.id, text: IMPROVED2.split("Mei Lin walked.").join("Mei Lin ran.") } });
  check("at most two redrafts of one composition", red3.status === 400 && /redrafted/.test(red3.data.error));

  // free redrafts (teacher setting), and the refund rule still only returns credits that were taken
  const sets = (await call(env, "/api/admin/settings", { token: adm })).data;
  check("settings expose the redraft price (default 1)", sets.redraftCost === 1);
  await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { redraftCost: 0 } });
  const o1 = await typed(env, other.token); await call(env, `/api/submissions/${o1.id}/start`, { method: "POST", token: other.token }); await drive(env, other.token, o1.id);
  const ob = await bal(env, other.token);
  const of = await call(env, "/api/submissions", { method: "POST", token: other.token, body: { parentId: o1.id, text: IMPROVED } });
  await call(env, `/api/submissions/${of.id || of.data.id}/start`, { method: "POST", token: other.token });
  check("with redrafts set to free, no credit is taken", (await bal(env, other.token)) === ob);
  state.mode = "ok";
  const nb = await typed(env, other.token); await call(env, `/api/submissions/${nb.id}/start`, { method: "POST", token: other.token });
  check("a brand-new composition still costs a credit", (await bal(env, other.token)) === ob - 1);
  await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { redraftCost: 1 } });

  // teacher switch: allow / disallow redrafts
  check("redrafts are allowed by default", (await call(env, "/api/admin/settings", { token: adm })).data.redraftEnabled === true && (await call(env, "/api/me", { token: u.token })).data.redraftEnabled === true);
  { const bare = fresh({}); const raw = bare.PSLE_DB._raw; raw.exec("DROP TABLE topics");
    const r = await call(bare, "/api/signup", { method: "POST", body: { username: "abc", classCode: "TEST23", password: "password123", consent: true } });
    check("an empty database gives a clear 'run schema.sql' message, not a vague error", r.status === 500 && /schema\.sql/.test(r.data.error)); }
  { // Gemini retires models: the default falls back by itself, but a model the teacher chose is respected
    const e2 = fresh({ GEMINI_API_KEY: "k1" }); __resetGeminiMissingForTests(); state.geminiMissing = ["gemini-3.8-flash"]; state.calls = [];
    const t2 = (await signup(e2, "fb@example.com")).data.token; const c2 = await typed(e2, t2);
    await call(e2, `/api/submissions/${c2.id}/start`, { method: "POST", token: t2 }); const r2 = await drive(e2, t2, c2.id);
    const g = state.calls.filter((c) => c.provider === "gemini").map((c) => c.url.match(/models\/([^:]+):/)[1]);
    check("when the default Gemini model is 'not found', marking falls back to the next model by itself", r2.status === "complete" && g[0] === "gemini-3.8-flash" && g.includes("gemini-3.6-flash"));
    state.geminiMissing = null; }
  { const e3 = fresh({ admin_user: "teacher_admin", admin_password: "adminpass1" }); const a3 = (await call(e3, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "adminpass1" } })).data.token;
    sql(e3).prepare("INSERT OR REPLACE INTO config (key,value) VALUES ('model_gemini','gemini-2.5-flash')").run();
    check("an old saved gemini-2.5-flash counts as 'not chosen', so the new default and fallbacks apply", (await call(e3, "/api/admin/settings", { token: a3 })).data.ai.geminiModel === "gemini-3.8-flash");
    await call(e3, "/api/admin/settings", { method: "POST", token: a3, body: { ai: { geminiModel: "gemini-3.8-flash" } } });
    check("saving the default model stores nothing, so future default changes reach this school", sql(e3).prepare("SELECT value FROM config WHERE key='model_gemini'").get().value === ""); }
  check("the fun look (Inky) is on by default for pupils and in settings", (await call(env, "/api/me", { token: u.token })).data.mascot === true && (await call(env, "/api/admin/settings", { token: adm })).data.mascot === true);
  await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { mascot: false } });
  check("the teacher can switch to the classic look and pupils see it", (await call(env, "/api/me", { token: u.token })).data.mascot === false && (await call(env, "/api/admin/settings", { token: adm })).data.mascot === false);
  check("a pupil cannot change the look", (await call(env, "/api/admin/settings", { method: "POST", token: u.token, body: { mascot: true } })).status === 403 && (await call(env, "/api/me", { token: u.token })).data.mascot === false);
  await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { mascot: true } });
  check("switching Inky back on works", (await call(env, "/api/me", { token: u.token })).data.mascot === true);
  await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { redraftEnabled: false } });
  const offTry = await call(env, "/api/submissions", { method: "POST", token: u.token, body: { parentId: first.id, text: IMPROVED + " extra words here" } });
  check("with redrafts switched off, a redraft is refused (403) and pupils are told", offTry.status === 403 && /turned redrafts off/.test(offTry.data.error) && (await call(env, "/api/me", { token: u.token })).data.redraftEnabled === false && (await call(env, "/api/progress", { token: u.token })).data.redraftEnabled === false);
  const brandNew = await typed(env, u.token);
  check("new compositions still work when redrafts are off", !!brandNew.id);
  await call(env, `/api/submissions/${brandNew.id}`, { method: "DELETE", token: u.token });
  await call(env, "/api/admin/settings", { method: "POST", token: adm, body: { redraftEnabled: true } });
  check("switching it back on allows redrafts again", (await call(env, "/api/admin/settings", { token: adm })).data.redraftEnabled === true);

  // streak preference
  check("a pupil can hide their streak", (await call(env, "/api/me/prefs", { method: "POST", token: u.token, body: { hideStreak: true } })).data.hideStreak === true && (await call(env, "/api/progress", { token: u.token })).data.streak.hidden === true);
  await call(env, "/api/me/prefs", { method: "POST", token: u.token, body: { hideStreak: false } });

  // habit challenge
  const habitBad = await call(env, "/api/habit", { method: "POST", token: u.token, body: { submissionId: first.id, lens: "nonsense" } });
  const hOther = await call(env, "/api/habit", { method: "POST", token: other.token, body: { submissionId: first.id, lens: "finesse" } });
  check("habit needs a real skill and your own composition", habitBad.status === 400 && hOther.status === 400);
  const hOk = await call(env, "/api/habit", { method: "POST", token: u.token, body: { submissionId: red2.data.id, lens: "finesse" } });
  pr = (await call(env, "/api/progress", { token: u.token })).data;
  check("accepting a habit stores the try-next sentence", hOk.status === 200 && pr.habit && pr.habit.lens === "finesse" && /slow it down/.test(pr.habit.text));
  const next = await typed(env, u.token, { text: ESSAY_TEXT.split("Paragraph").join("Section") });
  await call(env, `/api/submissions/${next.id}/start`, { method: "POST", token: u.token }); await drive(env, u.token, next.id);
  pr = (await call(env, "/api/progress", { token: u.token })).data;
  check("not met while the rating has not improved (Needs Work stays Needs Work)", pr.habit && pr.counts.habitsMet === 0);
  state.grade = gradeReply({ maturity: { ...gradeReply().maturity, lenses: { ...gradeReply().maturity.lenses, finesse: { rating: "Strong", comment: "Feelings now come through what Mei Lin does." } } } });
  await give((await me(u.token)).data.id, 2);
  const better = await typed(env, u.token, { text: ESSAY_TEXT.split("Paragraph").join("Chapter") });
  await call(env, `/api/submissions/${better.id}/start`, { method: "POST", token: u.token }); await drive(env, u.token, better.id);
  pr = (await call(env, "/api/progress", { token: u.token })).data;
  check("habit met by the next piece that shows it: +25 XP, badge, habit closed", pr.counts.habitsMet === 1 && pr.habit === null && pr.lastGain.habit && pr.lastGain.newBadges.includes("habit_keeper"), pr.lastGain);
  state.grade = null;

  // events
  await call(env, "/api/events", { method: "POST", token: u.token, body: { type: "wizard_step", step: 1, ref: "abc123" } });
  await call(env, "/api/events", { method: "POST", token: u.token, body: { type: "wizard_step", step: 2, ref: "abc123" } });
  await call(env, "/api/events", { method: "POST", token: u.token, body: { type: "evil", step: 2, ref: "abc123" } });
  await call(env, "/api/events", { method: "POST", token: u.token, body: { type: "wizard_step", step: 9, ref: "abc123" } });
  check("only wizard steps 1-4 are logged", sql(env).prepare("SELECT COUNT(*) AS n FROM events").get().n === 2);

  // analytics (teacher only)
  check("analytics is teacher-only", (await call(env, "/api/admin/analytics", { token: u.token })).status === 403 && (await call(env, "/api/admin/analytics")).status === 401);
  const an = (await call(env, "/api/admin/analytics", { token: adm })).data.analytics;
  const mine = an.pupils.find((p) => p.email === "game");
  check("analytics lists each pupil with XP, level, badges and recurring errors", mine && mine.compositions === 5 && mine.xp >= 60 && mine.badges.includes("habit_keeper") && mine.topErrors.length > 0 && an.totals.pupils === 2, mine);
  check("analytics: redraft impact, class weak spots, funnel and badge unlocks", an.growth.redraftImpact.pairs >= 1 && an.weak.errorTags.length > 0 && an.weak.lenses.length === 4 && an.engagement.funnel[0].count === 1 && an.engagement.badgeUnlocks.find((b) => b.id === "first_draft").pupils === 2);
  const csv = await call(env, "/api/admin/analytics.csv", { token: adm });
  check("CSV export has a header and a row per pupil", csv.status === 200 && /text\/csv/.test(csv.headers.get("content-type")) && csv.text.split("\n")[0].startsWith("name,username") && /game/.test(csv.text) && csv.text.trim().split("\n").length === 3);
  const tp = await call(env, `/api/admin/pupil-progress/${(await me(u.token)).data.id}`, { token: adm });
  check("the teacher can open one pupil's XP and badges", tp.status === 200 && tp.data.xp.xp === mine.xp);

  // deleting the account removes the new data too
  await call(env, "/api/me", { method: "DELETE", token: u.token, body: { password: "password123" } });
  check("deleting an account also removes its habits and events", sql(env).prepare("SELECT COUNT(*) AS n FROM habits").get().n === 0 && sql(env).prepare("SELECT COUNT(*) AS n FROM events").get().n === 0);
}

// ===== v1.1 upgrade file: a v1.0 database + migrations/v1_1.sql works and keeps its data =====
{
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  let v10 = fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
  v10 = v10.replace(/,\n  hide_streak[^\n]*\n\);/, "\n);").replace(/,\n  parent_id[\s\S]*?\n\);/, "\n);").split("-- v1.1: the \"Try next time\"")[0];
  db.exec(v10);
  check("the v1.0 stand-in has no v1.1 columns", !/hide_streak|parent_id/.test(db.prepare("SELECT group_concat(sql) AS s FROM sqlite_master").get().s));
  db.prepare("INSERT INTO users (id, email, display_name, pw_hash, created_at) VALUES ('u1','a@b.sg','A','x',1)").run();
  db.exec(fs.readFileSync(new URL("../migrations/v1_1.sql", import.meta.url), "utf8"));
  check("migration adds the columns and tables, keeps existing rows", db.prepare("SELECT hide_streak FROM users").get().hide_streak === 0 && db.prepare("SELECT COUNT(*) AS n FROM habits").get().n === 0 && db.prepare("SELECT COUNT(*) AS n FROM events").get().n === 0 && db.prepare("SELECT parent_id FROM submissions").all().length === 0);
}

// ===== v1.6: classes, class codes, teacher accounts, bulk pupils, AI confidence =====
{
  const env = fresh({ admin_user: "teacher_admin", admin_password: "adminpass1" });
  const login = (username, password, ip) => call(env, "/api/admin/login", { method: "POST", body: { username, password }, ip });
  const main = (await login("teacher_admin", "adminpass1")).data.token;
  const A = (path, o) => call(env, "/api/admin" + path, { token: main, ...(o || {}) });
  const clsA = (await A("/classes", { method: "POST", body: { name: "5 Integrity" } })).data;
  const clsB = (await A("/classes", { method: "POST", body: { name: "6 Honour" } })).data;
  check("admin creates classes with a 6-character code", /^[A-HJKMNP-Z2-9]{6}$/.test(clsA.code) && clsA.code !== clsB.code, clsA);
  check("duplicate class name refused", (await A("/classes", { method: "POST", body: { name: "5 integrity" } })).status === 409);
  const t1 = (await A("/teachers", { method: "POST", body: { username: "Ms.Tan", displayName: "Ms Tan", classIds: [clsA.id] } })).data;
  check("admin creates a teacher with a generated temporary password", t1.username === "ms.tan" && t1.tempPassword.length === 8, t1);
  check("a teacher cannot take the main admin's username", (await A("/teachers", { method: "POST", body: { username: "TEACHER_ADMIN" } })).status === 400);
  const tl = await login("ms.tan", t1.tempPassword);
  check("the teacher signs in with the temporary password and is told to change it", tl.status === 200 && tl.data.role === "admin" && tl.data.teacher === true && tl.data.mustChange === true);
  const tt = tl.data.token, T = (path, o) => call(env, "/api/admin" + path, { token: tt, ...(o || {}) });
  check("until they change it, everything else is refused", (await T("/overview")).status === 403 && (await T("/classes")).status === 403);
  check("the new password must differ and be 8+ characters", (await T("/me/password", { method: "POST", body: { current: t1.tempPassword, password: t1.tempPassword } })).status === 400 && (await T("/me/password", { method: "POST", body: { current: t1.tempPassword, password: "short" } })).status === 400 && (await T("/me/password", { method: "POST", body: { current: "wrong", password: "mynewpass99" } })).status === 403);
  check("the teacher sets their own password", (await T("/me/password", { method: "POST", body: { current: t1.tempPassword, password: "mynewpass99" } })).status === 200 && (await login("ms.tan", t1.tempPassword)).status === 403 && (await login("ms.tan", "mynewpass99")).data.mustChange === false);
  check("a teacher cannot see classes they are not assigned to", (await T("/classes")).data.classes.length === 1 && (await T("/classes")).data.classes[0].name === "5 Integrity");
  check("teachers cannot create classes, teachers, or open settings and AI health", (await T("/classes", { method: "POST", body: { name: "x" } })).status === 403 && (await T("/teachers")).status === 403 && (await T("/settings")).status === 403 && (await T("/ai-health")).status === 403);
  // pupils: one in each class
  const su = (u, code) => call(env, "/api/signup", { method: "POST", body: { username: u, classCode: code, password: "password123", consent: true } });
  const pA = (await su("pupil.a", clsA.code)).data.token, pB = (await su("pupil.b", clsB.code)).data.token;
  const subA = await typed(env, pA), subB = await typed(env, pB);
  await call(env, `/api/submissions/${subA.id}/start`, { method: "POST", token: pA }); await drive(env, pA, subA.id);
  await call(env, `/api/submissions/${subB.id}/start`, { method: "POST", token: pB }); await drive(env, pB, subB.id);
  const list = (await T("/submissions")).data.submissions;
  check("the teacher's composition list only has their own class's pupils", list.length === 1 && list[0].username === "pupil.a");
  check("and cannot open another class's composition", (await T(`/submissions/${subB.id}`)).status === 404 && (await T(`/submissions/${subA.id}`)).status === 200 && (await call(env, `/api/submissions/${subB.id}`, { token: tt })).status === 403);
  check("the main admin sees both classes", (await A("/submissions")).data.submissions.length === 2);
  const uids = Object.fromEntries(sql(env).prepare("SELECT username, id FROM users").all().map((r) => [r.username, r.id]));
  check("a teacher cannot reset another class's pupil, or read their progress", (await T(`/users/${uids["pupil.b"]}/password`, { method: "POST", body: { generate: true } })).status === 404 && (await T(`/pupil-progress/${uids["pupil.b"]}`)).status === 404 && (await T(`/users/${uids["pupil.a"]}/password`, { method: "POST", body: { generate: true } })).data.password.length === 8);
  check("users list and overview are scoped", (await T("/users")).data.users.length === 1 && (await T("/overview")).data.users === 1 && (await A("/overview")).data.users === 2);
  const an = (await T("/analytics")).data.analytics;
  check("analytics only include the teacher's pupils", an.pupils.length === 1 && an.pupils[0].email === "pupil.a");
  check("a teacher cannot ask for another class's analytics", (await T(`/analytics?classId=${clsB.id}`)).status === 403 && (await A(`/analytics?classId=${clsB.id}`)).data.analytics.pupils.length === 1);
  // re-roll
  const old = clsA.code;
  const rr = await T(`/classes/${clsA.id}/reroll`, { method: "POST" });
  check("a teacher can re-roll their class code; the old code stops working at once", rr.status === 200 && rr.data.code !== old && (await su("late.a", old)).status === 403 && (await su("late.a", rr.data.code)).status === 200);
  check("a teacher cannot re-roll another class's code", (await T(`/classes/${clsB.id}/reroll`, { method: "POST" })).status === 404);
  // bulk
  const bulk = await T(`/classes/${clsA.id}/pupils`, { method: "POST", body: { lines: "Aisha Rahman\nBen Lim, benlim, secretpass1\nCleo\n\nDup, benlim\nBad, a b, x" } });
  check("bulk create makes accounts with usernames and passwords", bulk.status === 200 && bulk.data.created.length === 3 && bulk.data.created.every((x) => USERNAME_OK.test(x.username) && x.password.length >= 8) && bulk.data.created[1].username === "benlim" && bulk.data.created[1].password === "secretpass1", bulk.data);
  check("bulk create reports the lines it skipped and why", bulk.data.skipped.length === 2 && bulk.data.skipped.every((x) => x.reason));
  check("bulk usernames start with the first name", /^aisha\d+$/.test(bulk.data.created[0].username) && /^cleo\d+$/.test(bulk.data.created[2].username));
  const lg = await call(env, "/api/login", { method: "POST", body: { username: bulk.data.created[0].username, password: bulk.data.created[0].password } });
  check("a bulk-made pupil can sign in, is in the class and has the free credit", lg.status === 200 && lg.data.credits === 1 && sql(env).prepare("SELECT class_id, consent_at FROM users WHERE username = ?").get(bulk.data.created[0].username).class_id === clsA.id);
  check("the card URL is the school's address", bulk.data.cardUrl === "https://plaininklab.englishgames.workers.dev/");
  check("a teacher cannot bulk-add to another class", (await T(`/classes/${clsB.id}/pupils`, { method: "POST", body: { lines: "X Y" } })).status === 404);
  check("bulk is capped at 60", (await T(`/classes/${clsA.id}/pupils`, { method: "POST", body: { lines: Array.from({ length: 61 }, (_, i) => "N" + i).join("\n") } })).status === 400);
  // teacher management
  check("admin assigns a class to a teacher and sees it", (await A(`/teachers/${t1.id}`, { method: "POST", body: { classIds: [clsA.id, clsB.id] } })).status === 200 && (await T("/classes")).data.classes.length === 2 && (await A("/teachers")).data.teachers[0].classIds.length === 2);
  const rs = await A(`/teachers/${t1.id}`, { method: "POST", body: { resetPassword: true } });
  check("admin resets a teacher's password (must change again)", rs.data.tempPassword.length === 8 && (await login("ms.tan", rs.data.tempPassword)).data.mustChange === true);
  await A(`/teachers/${t1.id}`, { method: "POST", body: { active: false } });
  check("a switched-off teacher cannot sign in, and a live session stops working", (await login("ms.tan", rs.data.tempPassword)).status === 403 && (await T("/overview")).status === 401);
  check("moving a pupil to another class works for the admin", (await A(`/users/${uids["pupil.a"]}/class`, { method: "POST", body: { classId: clsB.id } })).status === 200 && sql(env).prepare("SELECT class_id FROM users WHERE username = 'pupil.a'").get().class_id === clsB.id);
  check("the admin can delete a pupil account and their data", (await A(`/users/${uids["pupil.a"]}`, { method: "DELETE" })).status === 200 && !sql(env).prepare("SELECT 1 FROM users WHERE username = 'pupil.a'").get() && !sql(env).prepare("SELECT 1 FROM submissions WHERE id = ?").get(subA.id));
}

// ===== v1.6: AI score confidence (teacher-only; flag below 80%) =====
{
  const env = fresh({ admin_user: "teacher_admin", admin_password: "adminpass1" });
  const adm = (await call(env, "/api/admin/login", { method: "POST", body: { username: "teacher_admin", password: "adminpass1" } })).data.token;
  const tok = (await signup(env, "conf@example.com")).data.token;
  await call(env, `/api/admin/users/${sql(env).prepare("SELECT id FROM users").get().id}/credits`, { method: "POST", token: adm, body: { delta: 10 } });
  const mark = async (reply) => { state.grade = reply; const s = await typed(env, tok); await call(env, `/api/submissions/${s.id}/start`, { method: "POST", token: tok }); await drive(env, tok, s.id); return s.id; };
  const hi = await mark(gradeReply({ confidence: { percent: 91, reasons: [] } }));
  const lo = await mark(gradeReply({ confidence: { percent: 62, reasons: ["Sits on the Band 3/4 boundary", "Several unclear words"] } }));
  const none = await mark(gradeReply({ confidence: undefined }));
  const edge = await mark(gradeReply({ confidence: { percent: 80, reasons: [] } }));
  const forPupil = (await call(env, `/api/submissions/${lo}`, { token: tok })).data.submission;
  check("pupils never see the confidence (not in the result, not in the page data)", !/confidence/i.test(JSON.stringify(forPupil)));
  const forTeacher = (await call(env, `/api/admin/submissions/${lo}`, { token: adm })).data.submission;
  check("teachers see the percent, the reasons and the low flag", forTeacher.confidence.percent === 62 && forTeacher.confidence.low === true && forTeacher.confidence.reasons.length === 2);
  check("91% and exactly 80% are not flagged; below 80 is", (await call(env, `/api/admin/submissions/${hi}`, { token: adm })).data.submission.confidence.low === false && (await call(env, `/api/admin/submissions/${edge}`, { token: adm })).data.submission.confidence.low === false);
  check("a marking with no confidence still works and shows none", (await call(env, `/api/admin/submissions/${none}`, { token: adm })).data.submission.confidence === null && (await call(env, `/api/submissions/${none}`, { token: tok })).data.submission.status === "complete");
  const lst = (await call(env, "/api/admin/submissions", { token: adm })).data.submissions;
  check("the list carries confidence and can be filtered to the flagged ones", lst.find((x) => x.id === lo).confidence.low === true && (await call(env, "/api/admin/submissions?lowconf=1", { token: adm })).data.submissions.map((x) => x.id).join() === lo);
  check("the overview counts flagged markings", (await call(env, "/api/admin/overview", { token: adm })).data.lowConfidence === 1);
  const clamp = await mark(gradeReply({ confidence: { percent: 95, reasons: [] }, content: { score: 18, band: 5 }, areas: Object.fromEntries(Object.entries(gradeReply().areas).map(([k, v]) => [k, { ...v, band: 2 }])) }));
  const cr = (await call(env, `/api/admin/submissions/${clamp}`, { token: adm })).data.submission;
  check("if the guard-rails had to correct the AI's bands, its confidence is capped below 80 and says why", cr.warnings.includes("content_band_clamped") && cr.confidence.percent <= 70 && cr.confidence.low && /disagreed/.test(cr.confidence.reasons[0]), cr.confidence);
  const ext = await typed(env, tok);
  const reg = await call(env, `/api/admin/submissions/${ext.id}/external-grade`, { method: "POST", token: adm, body: { source: "ChatGPT", json: JSON.stringify(gradeReply({ confidence: { percent: 55, reasons: ["Unsure"] } })) } });
  check("an external AI's confidence is stored too, and kept from the pupil", reg.data.submission.confidence.percent === 55 && !/confidence/i.test(JSON.stringify((await call(env, `/api/submissions/${ext.id}`, { token: tok })).data.submission)));
  check("the marking prompt asks for the confidence and says it is teacher-only", /"confidence"/.test(GRADE_SYSTEM) && /teacher only/i.test(GRADE_SYSTEM));
}

// ===== v1.6 upgrade file: a v1.5 database + migrations/v1_6.sql =====
{
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, pw_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'parent', consent_at INTEGER, created_at INTEGER NOT NULL, last_login_at INTEGER, hide_streak INTEGER NOT NULL DEFAULT 0); CREATE TABLE submissions (id TEXT PRIMARY KEY, user_id TEXT);");
  db.prepare("INSERT INTO users (id, email, display_name, pw_hash, created_at) VALUES ('abcd1234-0000','Old.Pupil@x.sg','Old','x',1)").run();
  db.prepare("INSERT INTO users (id, email, display_name, pw_hash, created_at) VALUES ('efgh5678-0000','other@x.sg','Other','x',1)").run();
  db.exec(fs.readFileSync(new URL("../migrations/v1_6.sql", import.meta.url), "utf8"));
  check("v1.6 migration gives old pupils unique usernames and keeps their rows", db.prepare("SELECT username FROM users ORDER BY id").all().map((r) => r.username).join() === "old.pupil-abcd,other-efgh" && db.prepare("SELECT COUNT(*) AS n FROM classes").get().n === 0);
  check("and adds the confidence columns and the teacher tables", !!db.prepare("SELECT ai_confidence, confidence_note FROM submissions").all() && !!db.prepare("SELECT 1 FROM teachers").all() && !!db.prepare("SELECT 1 FROM class_teachers").all());
}

// ===== pupils change their own password =====
{
  const env = fresh();
  const tok = (await signup(env, "pw@example.com")).data.token;
  const ch = (b, t) => call(env, "/api/me/password", { method: "POST", token: t === undefined ? tok : t, body: b });
  check("must be signed in", (await ch({ current: "password123", password: "newpass456" }, null)).status === 401);
  check("wrong current password refused", (await ch({ current: "nope", password: "newpass456" })).status === 403);
  check("short or unchanged password refused", (await ch({ current: "password123", password: "short" })).status === 400 && (await ch({ current: "password123", password: "password123" })).status === 400);
  check("a pupil changes their own password", (await ch({ current: "password123", password: "newpass456" })).status === 200);
  const lg = (pw) => call(env, "/api/login", { method: "POST", body: { username: "pwx", password: pw } });
  check("the new password works and the old one does not", (await lg("newpass456")).status === 200 && (await lg("password123")).status === 403);
  for (let i = 0; i < 10; i++) await ch({ current: "bad" + i, password: "newpass789" });
  check("guessing the current password is rate limited", (await ch({ current: "newpass456", password: "newpass789" })).status === 429);
}

summary("backend");
