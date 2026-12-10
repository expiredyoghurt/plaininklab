/**
 * Plain Ink Lab - PSLE Composition Coach
 * One Cloudflare Worker: serves the page, the JSON API, the marking pipeline and the scheduled clean-up.
 * Built in the same style as Just a Chit-Chat v8.0.4 (single Worker, D1 + KV, provider-chain AI, hidden admin sign-in,
 * scheduled job, plain-Node tests against real SQLite) - see README.md for what is different and why.
 *
 * Storage
 *   KV  PSLE_DATA     session:<token> -> { role:"user"|"admin", userId, name }      (30 days for users, 6 hours for admin)
 *                     rl:<what>:<who>:<window> -> counter                            (sign-in / sign-up / submit rate limits)
 *   D1  PSLE_DB       users, topics, submissions, submission_images, credit_ledger, concerns, config, ai_stats, habits, events
 *   R2  PSLE_UPLOADS  uploads/<submissionId>/<page>   handwritten photos, deleted after 24 hours (rule + scheduled job)
 *                     topics/<imageId>                topic pictures uploaded by the teacher (kept until replaced; NOT covered by the 24-hour rule)
 *
 * Marking pipeline (no Cloudflare Workflows - Chitchat style: small, restartable steps)
 *   status: uploaded -> queued -> ocr -> needs_review? -> grading -> modelling -> complete | failed
 *   The pupil's page calls POST /api/submissions/:id/advance in a loop; each call does ONE stage (read handwriting /
 *   grade / write the model essay) inside its own request. If the page is closed, the scheduled job finishes the work.
 *   A lock (lock_until) stops two callers running the same stage. If every AI provider fails, the stage is retried;
 *   after 3 failed tries the composition is marked failed and the credit is refunded. There is NO offline fallback mark.
 *
 * Credits: append-only ledger. A credit is reserved when marking starts, refunded (once) if marking fails or the
 * composition is deleted before it is graded.
 */

import { PAGE_HTML } from "./frontend.js";
import { SEED_TOPICS } from "./seed-topics.js";
import { VULGAR_WORDS } from "./vulgarity-list.js";
import {
  AiError, AI_ERROR, runChain, noteAiStat, flushAiStats, loadAiStats, summariseAiStats, liveAiHealth,
  DEFAULT_GEMINI_MODEL, DEFAULT_GROQ_MODEL, DEFAULT_OPENROUTER_MODEL, isFreeOpenRouterModel, PROVIDER_IDS, buildAiCandidates,
} from "./ai.js";
import {
  PROMPT_VERSION, OCR_SYSTEM, OCR_USER, normalizeOcr, GRADE_SYSTEM, buildGradeUser, normalizeGrade, applyGuardrails,
  MODEL_SYSTEM, buildModelUser, normalizeModelEssay, finalizeModelEssay, splitParagraphs, countWords, wordCountOfParagraphs,
  DEFAULT_GRADING_SETTINGS, buildExternalPrompt, buildExternalPromptFor, EXTERNAL_BLANK_INPUT,
} from "./grading.js";

import { progressFor, analyticsFor, habitMet, changeRatio, MIN_CHANGE, RATING_N, LENS_KEYS, AREA_KEYS, BADGES } from "./game.js";

export { __resetAiHealthForTests, __resetAiStatsForTests } from "./ai.js";

const USER_SESSION_TTL = 60 * 60 * 24 * 30;
const ADMIN_SESSION_TTL = 60 * 60 * 6;
const HOUR_MS = 3600000;
const DAY_MS = 86400000;
const MAX_STAGE_TRIES = 3;
const STAGE_LOCK_MS = 150_000;
const STUCK_AFTER_MS = 4 * 60_000; // the scheduled job picks up a stage nobody has touched for this long
const IMAGE_MIMES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif", "application/pdf": "pdf" };
const TERMINAL = new Set(["complete", "failed"]);

// ---------- small helpers ----------
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json;charset=UTF-8", "cache-control": "no-store" } });
const badRequest = (msg) => json({ error: msg }, 400);
const uid = () => crypto.randomUUID();
const now = () => Date.now();
const clampInt = (v, lo, hi, d) => { if (v === null || v === undefined || v === "") return d; const n = Math.round(Number(v)); return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const envInt = (env, k, d) => { const n = Number(env && env[k]); return isFinite(n) && n > 0 ? n : d; };
const parseJson = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch (e) { return d; } };

function scanVulgarity(text) {
  let clean = text || "", flagged = false;
  for (const word of VULGAR_WORDS) {
    const re = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
    if (re.test(clean)) { flagged = true; clean = clean.replace(re, (m) => "*".repeat(m.length)); }
  }
  return { clean, flagged };
}
const cleanLine = (s, max) => String(s == null ? "" : s).replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  const len = Math.max(x.length, y.length, 32);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i++) diff |= (i < x.length ? x[i] : 0) ^ (i < y.length ? y[i] : 0);
  return diff === 0;
}
const toHex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (h) => new Uint8Array((h.match(/../g) || []).map((x) => parseInt(x, 16)));
const PBKDF2_ITERATIONS = 100000; // the most Workers allows
async function pbkdf2(password, saltBytes, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return toHex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations }, key, 256));
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2:${PBKDF2_ITERATIONS}:${toHex(salt)}:${await pbkdf2(password, salt, PBKDF2_ITERATIONS)}`;
}
async function verifyPassword(stored, password) {
  const p = String(stored || "").split(":");
  if (p[0] !== "pbkdf2" || p.length !== 4) return false;
  return timingSafeEqualStr(await pbkdf2(password, fromHex(p[2]), Number(p[1])), p[3]);
}

async function getConfig(env, key) {
  const row = await env.PSLE_DB.prepare("SELECT value FROM config WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}
async function setConfig(env, key, value) {
  await env.PSLE_DB.prepare("INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value).run();
}
async function getJsonConfig(env, key, fallback) {
  const raw = await getConfig(env, key);
  return parseJson(raw, fallback) ?? fallback;
}

// KV counter. Not atomic, which is fine for abuse limits (a few extra attempts slip through, never a lockout bug).
async function rateLimit(env, name, who, max, windowSec) {
  const key = `rl:${name}:${who}:${Math.floor(now() / (windowSec * 1000))}`;
  const n = Number((await env.PSLE_DATA.get(key)) || 0);
  if (n >= max) return false;
  await env.PSLE_DATA.put(key, String(n + 1), { expirationTtl: Math.max(60, windowSec * 2) });
  return true;
}
const clientIp = (request) => request.headers.get("cf-connecting-ip") || "local";

// ---------- sessions ----------
async function getSession(request, env) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const raw = await env.PSLE_DATA.get(`session:${token}`);
  return raw ? { token, ...JSON.parse(raw) } : null;
}
async function startSession(env, data, ttl) {
  const token = uid() + uid().replace(/-/g, "");
  await env.PSLE_DATA.put(`session:${token}`, JSON.stringify({ ...data, createdAt: now() }), { expirationTtl: ttl });
  return token;
}
const isAdmin = (s) => !!s && s.role === "admin";

// ---------- credits (append-only ledger) ----------
async function creditBalance(env, userId) {
  const row = await env.PSLE_DB.prepare("SELECT COALESCE(SUM(delta), 0) AS bal FROM credit_ledger WHERE user_id = ?").bind(userId).first();
  return row ? Number(row.bal) : 0;
}
async function ledgerAdd(env, o) {
  const r = await env.PSLE_DB.prepare("INSERT OR IGNORE INTO credit_ledger (id, user_id, delta, reason, submission_id, note, idempotency_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(uid(), o.userId, o.delta, o.reason, o.submissionId || null, o.note || null, o.key, now()).run();
  return !!(r && r.meta && r.meta.changes);
}
// One statement, so two quick taps can never both pass the balance check.
async function reserveCredit(env, userId, subId) {
  const key = "reserve:" + subId;
  const r = await env.PSLE_DB.prepare(
    "INSERT OR IGNORE INTO credit_ledger (id, user_id, delta, reason, submission_id, note, idempotency_key, created_at) " +
    "SELECT ?, ?, -1, 'reserve', ?, NULL, ?, ? WHERE (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?) >= 1"
  ).bind(uid(), userId, subId, key, now(), userId).run();
  if (r && r.meta && r.meta.changes) return { ok: true };
  const existing = await env.PSLE_DB.prepare("SELECT 1 AS x FROM credit_ledger WHERE idempotency_key = ?").bind(key).first();
  return existing ? { ok: true, already: true } : { ok: false };
}
// Refunds exactly once, and only if a credit was actually reserved for this composition.
async function refundCredit(env, userId, subId, note) {
  const r = await env.PSLE_DB.prepare(
    "INSERT OR IGNORE INTO credit_ledger (id, user_id, delta, reason, submission_id, note, idempotency_key, created_at) " +
    "SELECT ?, ?, 1, 'refund', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM credit_ledger WHERE idempotency_key = ?)"
  ).bind(uid(), userId, subId, note || null, "refund:" + subId, now(), "reserve:" + subId).run();
  return !!(r && r.meta && r.meta.changes);
}

// ---------- v1.1: progress, redrafts, analytics (the maths lives in game.js) ----------
const DEFAULT_REDRAFT_COST = 1; // credits a redraft costs; the teacher can set 0 (free) in Settings
async function mascotOn(env) { return (await getConfig(env, "mascot_enabled")) !== "0"; } // teacher switch: fun look with Inky (default) or classic
async function redraftsAllowed(env) { return (await getConfig(env, "redraft_enabled")) !== "0"; } // teacher switch; on by default
async function getRedraftCost(env) { return clampInt(await getConfig(env, "redraft_cost"), 0, 1, DEFAULT_REDRAFT_COST); }
const MAX_REDRAFTS = 2; // per composition chain: the first piece + 2 redrafts
async function chainDepth(env, row) { // how many earlier versions this composition has
  let depth = 0, cur = row;
  while (cur && cur.parent_id && depth < 5) { cur = await env.PSLE_DB.prepare("SELECT id, parent_id FROM submissions WHERE id = ?").bind(cur.parent_id).first(); if (cur) depth++; }
  return depth;
}
function toGameSub(r) {
  const paras = parseJson(r.paragraphs, []);
  return { id: r.id, user_id: r.user_id, parent_id: r.parent_id || null, topic_id: r.topic_id, topic: r.topic_title, completed_at: Number(r.completed_at || r.updated_at || r.created_at), text: Array.isArray(paras) ? paras.join("\n\n") : "", wordCount: r.word_count, total: r.total_score, grade: parseJson(r.grade, null) };
}
async function loadCompleted(env, userId) {
  const sel = "SELECT id, user_id, parent_id, topic_id, topic_title, completed_at, updated_at, created_at, paragraphs, word_count, grade, total_score FROM submissions WHERE status = 'complete' AND grade IS NOT NULL";
  const q = userId ? env.PSLE_DB.prepare(sel + " AND user_id = ? ORDER BY COALESCE(completed_at, updated_at) ASC LIMIT 2000").bind(userId) : env.PSLE_DB.prepare(sel + " ORDER BY COALESCE(completed_at, updated_at) ASC LIMIT 20000");
  return ((await q.all()).results || []).map(toGameSub).filter((s) => s.grade && s.grade.areas);
}
// A habit is met by the first later composition that shows it. Worked out when progress is looked at, then remembered.
async function loadHabits(env, userId, subs) {
  const rows = ((await env.PSLE_DB.prepare("SELECT * FROM habits WHERE user_id = ? ORDER BY created_at ASC").bind(userId).all()).results || []);
  for (const h of rows) {
    if (h.met_submission) continue;
    const hit = habitMet(h, subs);
    if (hit) { h.met_submission = hit.id; h.met_at = hit.completed_at; await env.PSLE_DB.prepare("UPDATE habits SET met_submission = ?, met_at = ? WHERE id = ?").bind(hit.id, hit.completed_at, h.id).run(); }
  }
  return rows;
}
async function pupilProgress(env, userId) {
  const subs = await loadCompleted(env, userId), habits = await loadHabits(env, userId, subs);
  const u = await env.PSLE_DB.prepare("SELECT hide_streak FROM users WHERE id = ?").bind(userId).first();
  const out = progressFor(subs, habits, { hideStreak: !!(u && u.hide_streak) }, now());
  const open = habits.filter((h) => !h.met_submission).pop();
  out.habit = open ? { id: open.id, lens: open.lens, text: open.text, since: open.created_at } : null;
  out.redraftCost = await getRedraftCost(env);
  out.redraftEnabled = await redraftsAllowed(env);
  return out;
}
async function analyticsData(env, days) {
  const users = ((await env.PSLE_DB.prepare("SELECT id, display_name, email, hide_streak FROM users").all()).results || []);
  const subs = await loadCompleted(env, null);
  const habits = ((await env.PSLE_DB.prepare("SELECT * FROM habits").all()).results || []);
  const events = ((await env.PSLE_DB.prepare("SELECT user_id, type, step, ref, created_at FROM events WHERE created_at >= ?").bind(now() - days * DAY_MS).all()).results || []);
  const by = new Map(users.map((u) => [u.id, { id: u.id, name: u.display_name, email: u.email, hideStreak: !!u.hide_streak, subs: [], habits: [] }]));
  for (const s of subs) { const p = by.get(s.user_id); if (p) p.subs.push(s); }
  for (const h of habits) { const p = by.get(h.user_id); if (p) { if (!h.met_submission) { const hit = habitMet(h, p.subs); if (hit) { h.met_submission = hit.id; h.met_at = hit.completed_at; } } p.habits.push(h); } }
  const cut = now() - days * DAY_MS;
  const pupils = [...by.values()].map((p) => ({ ...p, subs: p.subs })); // all history feeds levels; the window only limits events
  return { analytics: analyticsFor(pupils, events.filter((e) => e.created_at >= cut), now()), windowDays: days };
}
const csvCell = (v) => { const t = String(v == null ? "" : v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
function analyticsCsv(a) {
  const head = ["name", "email", "compositions", "redrafts", "first_total", "latest_total", "change", "xp", "level", "streak_weeks", "badges", "habits_met", "last_composition", "quiet", "stalled", "top_errors"];
  const lines = [head.join(",")];
  for (const r of a.pupils) lines.push([r.name, r.email, r.compositions, r.redrafts, r.firstTotal, r.lastTotal, r.change, r.xp, r.levelName, r.streak, r.badges.length, r.habitsMet, r.lastAt ? new Date(r.lastAt + 8 * 3600000).toISOString().slice(0, 10) : "", r.quiet ? "yes" : "", r.stalled ? "yes" : "", r.topErrors.map((e) => e.tag + " x" + e.n).join("; ")].map(csvCell).join(","));
  return lines.join("\n") + "\n";
}

// ---------- settings ----------
const DEFAULT_SIGNUP_BONUS = 1;
async function getSignupBonus(env) { return clampInt(await getConfig(env, "signup_bonus"), 0, 50, DEFAULT_SIGNUP_BONUS); }
async function getAiSettings(env) {
  const { results } = await env.PSLE_DB.prepare("SELECT key, value FROM config WHERE key IN ('model_gemini','model_groq','model_openrouter','ai_allowed')").all();
  const m = Object.fromEntries((results || []).map((r) => [r.key, r.value]));
  const allowed = parseJson(m.ai_allowed, null);
  return {
    geminiModel: (m.model_gemini || "").trim() || DEFAULT_GEMINI_MODEL,
    groqModel: (m.model_groq || "").trim() || DEFAULT_GROQ_MODEL,
    openRouterModel: (m.model_openrouter || "").trim() || DEFAULT_OPENROUTER_MODEL,
    allowed: new Set(Array.isArray(allowed) ? allowed.filter((p) => PROVIDER_IDS.includes(p)) : PROVIDER_IDS),
  };
}
async function getGradingSettings(env) {
  const raw = await getJsonConfig(env, "grading_settings", {});
  return {
    hardCapWords: clampInt(raw.hardCapWords, 20, 400, DEFAULT_GRADING_SETTINGS.hardCapWords),
    softCapWords: clampInt(raw.softCapWords, 20, 600, DEFAULT_GRADING_SETTINGS.softCapWords),
    minWords: clampInt(raw.minWords, 5, 200, DEFAULT_GRADING_SETTINGS.minWords),
    maxWords: clampInt(raw.maxWords, 200, 3000, DEFAULT_GRADING_SETTINGS.maxWords),
  };
}
const handwritingAvailable = (env) => !!(env.GEMINI_API_KEY || env.GEMINI_API_KEY_2);

// ---------- topics ----------
const seeded = new WeakSet();
async function ensureSeeded(env) {
  if (seeded.has(env.PSLE_DB)) return;
  const row = await env.PSLE_DB.prepare("SELECT COUNT(*) AS n FROM topics").first();
  if (row && Number(row.n) === 0) {
    const t0 = now();
    const stmts = SEED_TOPICS.map((t, i) => env.PSLE_DB.prepare("INSERT OR IGNORE INTO topics (id, title, tags, pictures, active, sort_order, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)").bind(t.id, t.title, JSON.stringify(t.tags), JSON.stringify(t.pictures), i, t0 + i));
    await env.PSLE_DB.batch(stmts);
  }
  seeded.add(env.PSLE_DB);
}
const rowToTopic = (r) => ({ id: r.id, title: r.title, tags: parseJson(r.tags, []), pictures: parseJson(r.pictures, []), active: !!r.active });
// A topic picture = the description the AI reads (required) + optionally the real picture shown to pupils and teachers:
// `image` is the id of a file the teacher uploaded (R2 topics/<id>); `imageUrl` is an older https link.
const TOPIC_IMAGE_ID = /^[0-9a-f]{32}$/;
const TOPIC_IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp"];
const MAX_TOPIC_IMAGE_BYTES = 3 * 1024 * 1024;
const topicImageKey = (id) => `topics/${id}`;
function sanitizePictures(raw) {
  return (Array.isArray(raw) ? raw : []).map((p) => ({
    description: cleanLine(p && (p.description ?? p), 400),
    image: TOPIC_IMAGE_ID.test(String(p && p.image || "")) ? String(p.image) : "",
    imageUrl: /^https:\/\//.test(String(p && p.imageUrl || "")) ? String(p.imageUrl).slice(0, 500) : "",
  })).filter((p) => p.description).slice(0, 3);
}
function looksLikeImage(bytes, mime) {
  const b = new Uint8Array(bytes.slice(0, 12));
  if (mime === "image/jpeg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === "image/png") return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  if (mime === "image/webp") return b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  return false;
}
const imageIdsOf = (pictures) => (Array.isArray(pictures) ? pictures : []).map((p) => p && p.image).filter(Boolean);
// pictures that were on the topic before and are not any more are removed from storage
async function dropRemovedTopicImages(env, before, after) {
  const keep = new Set(imageIdsOf(after));
  for (const id of imageIdsOf(before)) if (!keep.has(id)) { try { await env.PSLE_UPLOADS.delete(topicImageKey(id)); } catch (e) { console.log("[r2] delete failed " + id); } }
}

// ---------- submissions: row <-> API ----------
function rowToSubmission(row, opts) {
  const admin = !!(opts && opts.admin);
  const grade = parseJson(row.grade, null);
  const essay = parseJson(row.model_essay, null);
  const out = {
    id: row.id, topic: row.topic_title, pictures: parseJson(row.pictures, []), pictureUsed: row.picture_used, inputType: row.input_type, pages: row.pages,
    status: row.status, createdAt: row.created_at, completedAt: row.completed_at, wordCount: row.word_count,
    paragraphs: parseJson(row.paragraphs, null), titleLine: row.title_line, ocr: parseJson(row.ocr, null),
    modelEssayState: essay ? "ready" : row.status === "complete" ? "unavailable" : row.status === "modelling" ? "pending" : "none",
    result: grade ? { total: row.total_score, content: { score: row.content_score, band: row.content_band }, language: { score: row.language_score, band: row.language_band }, grade } : null,
    modelEssay: essay,
  };
  if (out.result) delete out.result.grade.warnings; // guard-rail notes are for the admin only
  if (row.ext_text && (admin || row.ext_shared)) {
    out.externalMarking = { source: row.ext_source, total: row.ext_total, content: row.ext_content, language: row.ext_language, text: row.ext_text, at: row.ext_at };
    if (admin) out.externalMarking.shared = !!row.ext_shared;
  }
  if (admin) Object.assign(out, { userId: row.user_id, markedBy: row.marked_by, warnings: parseJson(row.warnings, []), promptVersion: row.prompt_version, tries: row.tries, errorMessage: row.error_message, userEmail: row.email });
  return out;
}
async function loadSubmission(env, id) {
  return env.PSLE_DB.prepare("SELECT s.*, u.email AS email FROM submissions s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?").bind(id).first();
}
const ownsOrAdmin = (session, row) => !!row && !!session && (isAdmin(session) || (session.role === "user" && session.userId === row.user_id));

// ---------- R2 uploads ----------
const uploadKey = (subId, page) => `uploads/${subId}/${page}`;
async function deleteImages(env, subId) {
  const { results } = await env.PSLE_DB.prepare("SELECT r2_key FROM submission_images WHERE submission_id = ? AND deleted_at IS NULL").bind(subId).all();
  for (const r of results || []) { try { await env.PSLE_UPLOADS.delete(r.r2_key); } catch (e) { console.log("[r2] delete failed " + r.r2_key); } }
  await env.PSLE_DB.prepare("UPDATE submission_images SET deleted_at = ? WHERE submission_id = ? AND deleted_at IS NULL").bind(now(), subId).run();
}
async function deleteSubmissionData(env, subId) {
  await deleteImages(env, subId);
  await env.PSLE_DB.prepare("DELETE FROM submission_images WHERE submission_id = ?").bind(subId).run();
  await env.PSLE_DB.prepare("DELETE FROM concerns WHERE submission_id = ?").bind(subId).run();
  await env.PSLE_DB.prepare("DELETE FROM submissions WHERE id = ?").bind(subId).run();
}
// The PDPA clean-up: anything past its expiry goes, whatever the submission's state. Run by the scheduled job.
export async function sweepImages(env, limit) {
  const t = now();
  let removed = 0;
  const { results } = await env.PSLE_DB.prepare("SELECT id, r2_key FROM submission_images WHERE expires_at < ? AND deleted_at IS NULL ORDER BY expires_at LIMIT ?").bind(t, limit || 100).all();
  for (const r of results || []) {
    try { await env.PSLE_UPLOADS.delete(r.r2_key); await env.PSLE_DB.prepare("UPDATE submission_images SET deleted_at = ? WHERE id = ?").bind(t, r.id).run(); removed++; }
    catch (e) { console.log("[r2] sweep delete failed " + r.r2_key); }
  }
  // belt and braces: an object with no database row (a half-finished upload) is removed once it is older than the limit
  const ttl = envInt(env, "UPLOAD_TTL_HOURS", 24) * HOUR_MS;
  try {
    const listed = await env.PSLE_UPLOADS.list({ prefix: "uploads/", limit: 200 });
    for (const o of listed.objects || []) {
      const uploaded = o.uploaded instanceof Date ? o.uploaded.getTime() : Number(o.uploaded) || 0;
      if (uploaded && t - uploaded > ttl + HOUR_MS) { await env.PSLE_UPLOADS.delete(o.key); removed++; }
    }
  } catch (e) { console.log("[r2] list failed: " + (e && e.message)); }
  // topic pictures that no topic uses any more (uploaded but never saved) go after a day; saved ones are never touched
  try {
    const { results: topicRows } = await env.PSLE_DB.prepare("SELECT pictures FROM topics").all();
    const used = new Set((topicRows || []).flatMap((r) => imageIdsOf(parseJson(r.pictures, []))));
    const listed = await env.PSLE_UPLOADS.list({ prefix: "topics/", limit: 500 });
    for (const o of listed.objects || []) {
      const uploaded = o.uploaded instanceof Date ? o.uploaded.getTime() : Number(o.uploaded) || 0;
      if (uploaded && t - uploaded > 24 * HOUR_MS && !used.has(o.key.slice("topics/".length))) { await env.PSLE_UPLOADS.delete(o.key); removed++; }
    }
  } catch (e) { console.log("[r2] topic-image sweep failed: " + (e && e.message)); }
  return removed;
}
function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return btoa(bin);
}

// ---------- the marking pipeline ----------
const nextStageFor = (row) => (row.input_type === "handwritten" && !row.paragraphs ? "ocr" : "grading");

async function setStatus(env, id, status, extra) {
  const sets = ["status = ?", "updated_at = ?"], vals = [status, now()];
  for (const [k, v] of Object.entries(extra || {})) { sets.push(k + " = ?"); vals.push(v); }
  await env.PSLE_DB.prepare(`UPDATE submissions SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
}

async function runOcrStage(env, row, budget) {
  const { results } = await env.PSLE_DB.prepare("SELECT page_no, r2_key, mime FROM submission_images WHERE submission_id = ? AND deleted_at IS NULL ORDER BY page_no").bind(row.id).all();
  if (!results || results.length < row.pages) throw new AiError(AI_ERROR.INVALID_REQUEST, "photos are no longer available");
  const images = [];
  for (const im of results) {
    const obj = await env.PSLE_UPLOADS.get(im.r2_key);
    if (!obj) throw new AiError(AI_ERROR.INVALID_REQUEST, "a photo is missing");
    images.push({ mimeType: im.mime, base64: bytesToBase64(new Uint8Array(await obj.arrayBuffer())) });
  }
  const { result, provider } = await runChain(env, {
    prompts: { system: OCR_SYSTEM, user: OCR_USER, images, temperature: 0.1 }, normalize: normalizeOcr, visionOnly: true,
    settings: await getAiSettings(env), requestTimeoutMs: 70_000, totalMs: 110_000, budget,
  });
  noteAiStat("s.ocr.ok");
  const poor = result.legibility === "poor";
  await setStatus(env, row.id, poor ? "needs_review" : "grading", {
    paragraphs: JSON.stringify(result.paragraphs), title_line: result.title, word_count: wordCountOfParagraphs(result.paragraphs),
    ocr: JSON.stringify({ legibility: result.legibility, illegible_count: result.illegible_count, uncertain_count: result.uncertain_count, notes: result.notes, readBy: provider }), tries: 0,
  });
}

async function runGradeStage(env, row, budget) {
  const paragraphs = parseJson(row.paragraphs, []);
  const sub = { ...row, paragraphs, pictures: parseJson(row.pictures, []) };
  const { result, provider } = await runChain(env, {
    prompts: { system: GRADE_SYSTEM, user: buildGradeUser(sub), temperature: 0.2 }, normalize: normalizeGrade,
    settings: await getAiSettings(env), requestTimeoutMs: 80_000, totalMs: 120_000, budget,
  });
  const g = applyGuardrails(result, paragraphs, await getGradingSettings(env));
  noteAiStat("s.grading.ok");
  noteAiStat("u." + provider);
  const warnings = g.warnings; delete g.warnings;
  await setStatus(env, row.id, "modelling", {
    grade: JSON.stringify(g), content_score: g.content.score, content_band: g.content.band, language_score: g.language.score, language_band: g.language.band,
    total_score: g.total, warnings: JSON.stringify(warnings), marked_by: provider, prompt_version: PROMPT_VERSION, word_count: g.word_count, tries: 0, error_message: null,
  });
}

async function runModelStage(env, row, budget) {
  const paragraphs = parseJson(row.paragraphs, []);
  const grade = parseJson(row.grade, null);
  const sub = { ...row, paragraphs, pictures: parseJson(row.pictures, []) };
  const make = (note) => ({ system: MODEL_SYSTEM, user: buildModelUser(sub, grade, note), temperature: 0.7 });
  const { result } = await runChain(env, {
    prompts: make(null), normalize: normalizeModelEssay, finalize: (r, attempt) => finalizeModelEssay(r, attempt, make),
    settings: await getAiSettings(env), requestTimeoutMs: 80_000, totalMs: 120_000, budget,
  });
  noteAiStat("s.modelling.ok");
  await setStatus(env, row.id, "complete", { model_essay: JSON.stringify(result), completed_at: now(), tries: 0 });
}

// A stage failed (every provider). Retry later; give up (and refund) after MAX_STAGE_TRIES. The model essay is a bonus:
// if it cannot be written, the graded composition is still delivered and the pupil can ask for the essay again.
async function failStage(env, row, stage, err) {
  const category = err instanceof AiError ? err.category : "unknown";
  noteAiStat("s." + stage + ".fail");
  const tries = (row.tries || 0) + 1;
  if (stage === "modelling" && tries >= 2) {
    await setStatus(env, row.id, "complete", { completed_at: now(), tries: 0, error_message: "model essay unavailable (" + category + ")" });
    return { status: "complete", gaveUp: false };
  }
  if (tries >= MAX_STAGE_TRIES) {
    await setStatus(env, row.id, "failed", { tries, error_message: stage + " failed (" + category + ")" });
    await refundCredit(env, row.user_id, row.id, "marking failed");
    return { status: "failed", gaveUp: true };
  }
  await setStatus(env, row.id, row.status, { tries, error_message: stage + " retrying (" + category + ")" });
  return { status: row.status, gaveUp: false };
}

/**
 * Runs the next stage of one composition. Safe to call repeatedly and from several places at once.
 * Returns { status, tries, busy?, message? } - never throws for an AI failure.
 */
export async function advanceSubmission(env, id, opts) {
  let row = await loadSubmission(env, id);
  if (!row) return { status: "missing" };
  if (["uploaded", "needs_review", "complete", "failed"].includes(row.status)) return { status: row.status, tries: row.tries };
  const t = now();
  const lock = await env.PSLE_DB.prepare("UPDATE submissions SET lock_until = ? WHERE id = ? AND (lock_until IS NULL OR lock_until < ?)").bind(t + STAGE_LOCK_MS, id, t).run();
  if (!(lock && lock.meta && lock.meta.changes)) return { status: row.status, tries: row.tries, busy: true };
  try {
    row = await loadSubmission(env, id); // re-read now that we own the lock
    if (["complete", "failed", "needs_review", "uploaded"].includes(row.status)) return { status: row.status, tries: row.tries };
    let stage = row.status;
    if (stage === "queued") { stage = nextStageFor(row) === "ocr" ? "ocr" : "grading"; await setStatus(env, id, stage); row.status = stage; }
    const budget = opts && opts.budget;
    try {
      if (stage === "ocr") await runOcrStage(env, row, budget);
      else if (stage === "grading") await runGradeStage(env, row, budget);
      else if (stage === "modelling") await runModelStage(env, row, budget);
    } catch (err) {
      console.log("[pipeline] " + stage + " failed for " + id + ": " + ((err && err.message) || err));
      const f = await failStage(env, row, stage, err);
      return { status: f.status, tries: (row.tries || 0) + 1, retry: !f.gaveUp };
    }
    const after = await loadSubmission(env, id);
    return { status: after.status, tries: after.tries };
  } finally {
    await env.PSLE_DB.prepare("UPDATE submissions SET lock_until = NULL WHERE id = ?").bind(id).run().catch(() => {});
  }
}

// ---------- scheduled job ----------
export async function runScheduled(env) {
  const out = { images: 0, rescued: 0, failedOld: 0 };
  try { out.images = await sweepImages(env, 100); } catch (e) { console.log("[cron] sweep failed: " + (e && e.message)); }
  const t = now();
  try {
    // 1. drafts nobody started for a day are removed (photos are already gone by then)
    const { results: drafts } = await env.PSLE_DB.prepare("SELECT id FROM submissions WHERE status = 'uploaded' AND created_at < ? LIMIT 50").bind(t - DAY_MS).all();
    for (const d of drafts || []) await deleteSubmissionData(env, d.id);
    // 2. anything stuck in a working state for a day is failed and refunded (the job below cannot save it)
    const { results: old } = await env.PSLE_DB.prepare("SELECT id, user_id FROM submissions WHERE status IN ('queued','ocr','grading','modelling') AND updated_at < ? LIMIT 50").bind(t - DAY_MS).all();
    for (const o of old || []) { await setStatus(env, o.id, "failed", { error_message: "timed out" }); await refundCredit(env, o.user_id, o.id, "timed out"); out.failedOld++; }
    // 3. finish interrupted markings (page closed, or the AI was briefly down) - two per run keeps the job gentle
    const { results: stuck } = await env.PSLE_DB.prepare("SELECT id FROM submissions WHERE status IN ('queued','ocr','grading','modelling') AND updated_at < ? AND (lock_until IS NULL OR lock_until < ?) ORDER BY updated_at LIMIT 2").bind(t - STUCK_AFTER_MS, t).all();
    for (const s of stuck || []) {
      // keep going stage by stage (read -> grade -> model essay) until it finishes or a stage fails; failures wait for the next run
      for (let step = 0; step < 3; step++) {
        const r = await advanceSubmission(env, s.id, { budget: { used: 0, max: 24 } });
        if (r.busy || r.retry || TERMINAL.has(r.status) || r.status === "needs_review") break;
      }
      out.rescued++;
    }
    // 4. statistics older than 35 days
    await env.PSLE_DB.prepare("DELETE FROM ai_stats WHERE bucket < ?").bind(Math.floor((t - 35 * DAY_MS) / HOUR_MS)).run();
  } catch (e) { console.log("[cron] job failed: " + (e && e.message)); }
  return out;
}

// ---------- entry points ----------
export default {
  async scheduled(event, env, ctx) {
    const job = runScheduled(env).then(() => flushAiStats(env));
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(job); else await job;
  },
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(request, env, ctx);
    } finally {
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(flushAiStats(env)); else await flushAiStats(env);
    }
  },
};

const PAGE_HEADERS = {
  "content-type": "text/html;charset=UTF-8",
  "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "same-origin", "cache-control": "no-cache",
};

async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  if (pathname === "/" || pathname === "/index.html") return new Response(PAGE_HTML, { headers: PAGE_HEADERS });
  if (!pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
  try {
    await ensureSeeded(env);

    // ----- public -----
    if (pathname === "/api/public-config" && method === "GET") {
      return json({ signupBonus: await getSignupBonus(env), handwriting: handwritingAvailable(env) });
    }
    // ----- auth -----
    if (pathname === "/api/signup" && method === "POST") {
      const ip = clientIp(request);
      if (!(await rateLimit(env, "signup", ip, 10, 3600))) return json({ error: "Too many sign-ups from this connection. Please try again later." }, 429);
      const b = await request.json().catch(() => ({}));
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) return badRequest("Please enter a valid email address.");
      if (password.length < 8 || password.length > 200) return badRequest("Please choose a password of at least 8 characters.");
      const name = scanVulgarity(cleanLine(b.displayName, 40)).clean;
      if (!name) return badRequest("Please enter a name to show on your account.");
      if (b.consent !== true) return badRequest("Please tick the box to agree to how we handle compositions and photos.");
      if (await env.PSLE_DB.prepare("SELECT 1 AS x FROM users WHERE email = ?").bind(email).first()) return json({ error: "An account with this email already exists. Try signing in." }, 409);
      const id = uid();
      await env.PSLE_DB.prepare("INSERT INTO users (id, email, display_name, pw_hash, role, consent_at, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, email, name, await hashPassword(password), b.role === "student" ? "student" : "parent", now(), now(), now()).run();
      const bonus = await getSignupBonus(env);
      if (bonus > 0) await ledgerAdd(env, { userId: id, delta: bonus, reason: "signup_bonus", key: "signup:" + id });
      const token = await startSession(env, { role: "user", userId: id, name }, USER_SESSION_TTL);
      return json({ token, name, role: "user", credits: await creditBalance(env, id) });
    }
    if (pathname === "/api/login" && method === "POST") {
      const b = await request.json().catch(() => ({}));
      const email = String(b.email || "").trim().toLowerCase();
      const ip = clientIp(request);
      if (!(await rateLimit(env, "login", email + "|" + ip, 10, 900))) return json({ error: "Too many tries. Please wait a few minutes and try again." }, 429);
      const user = await env.PSLE_DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
      // always do a hash, so a missing account and a wrong password take the same time
      const ok = user ? await verifyPassword(user.pw_hash, String(b.password || "")) : (await pbkdf2("x", new Uint8Array(16), PBKDF2_ITERATIONS), false);
      if (!ok) return json({ error: "That email and password don't match." }, 403);
      await env.PSLE_DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").bind(now(), user.id).run();
      const token = await startSession(env, { role: "user", userId: user.id, name: user.display_name }, USER_SESSION_TTL);
      return json({ token, name: user.display_name, role: "user", credits: await creditBalance(env, user.id) });
    }
    if (pathname === "/api/admin/login" && method === "POST") {
      const b = await request.json().catch(() => ({}));
      if (!(await rateLimit(env, "admin", clientIp(request), 8, 900))) return json({ error: "Too many tries. Please wait a few minutes." }, 429);
      // Teacher sign-in comes from two Worker secrets only: admin_user and admin_password (never stored in the database or the code)
      const secretUser = typeof env.admin_user === "string" ? env.admin_user.trim() : "", secretPw = typeof env.admin_password === "string" ? env.admin_password : "";
      if (!secretUser || !secretPw) return json({ error: "Teacher sign-in is not set up yet. The Worker secrets admin_user and admin_password are missing (see the README)." }, 500);
      const userOk = timingSafeEqualStr(String(b.username || "").trim().toLowerCase(), secretUser.toLowerCase());
      const pwOk = timingSafeEqualStr(String(b.password || ""), secretPw);
      if (!(userOk && pwOk)) return json({ error: "Not authorised." }, 403); // both are always compared, so timing does not reveal which was wrong
      return json({ token: await startSession(env, { role: "admin", name: "Admin" }, ADMIN_SESSION_TTL), name: "Admin", role: "admin" });
    }

    const session = await getSession(request, env);
    if (pathname === "/api/logout" && method === "POST") { if (session) await env.PSLE_DATA.delete("session:" + session.token); return json({ ok: true }); }
    if (!session) return json({ error: "Please sign in first." }, 401);

    const ti = /^\/api\/topic-images\/([0-9a-f]{32})$/.exec(pathname);
    if (ti && method === "GET") { // topic pictures: any signed-in pupil or teacher (the page loads them with the sign-in token)
      const obj = await env.PSLE_UPLOADS.get(topicImageKey(ti[1]));
      if (!obj) return json({ error: "That picture wasn't found." }, 404);
      const ct = (obj.httpMetadata && obj.httpMetadata.contentType) || "image/jpeg";
      return new Response(obj.body, { headers: { "content-type": TOPIC_IMAGE_MIMES.includes(ct) ? ct : "image/jpeg", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" } });
    }
    if (pathname.startsWith("/api/admin/")) {
      if (!isAdmin(session)) return json({ error: "Not authorised." }, 403);
      return await handleAdmin(request, env, url, session);
    }
    if (session.role !== "user") return json({ error: "Please sign in with your account." }, 403);

    // ----- the signed-in account -----
    if (pathname === "/api/me" && method === "GET") {
      const u = await env.PSLE_DB.prepare("SELECT id, email, display_name, role FROM users WHERE id = ?").bind(session.userId).first();
      if (!u) return json({ error: "Please sign in first." }, 401);
      return json({ id: u.id, email: u.email, name: u.display_name, credits: await creditBalance(env, u.id), handwriting: handwritingAvailable(env), redraftCost: await getRedraftCost(env), redraftEnabled: await redraftsAllowed(env), mascot: await mascotOn(env) });
    }
    if (pathname === "/api/me" && method === "DELETE") {
      const b = await request.json().catch(() => ({}));
      const u = await env.PSLE_DB.prepare("SELECT * FROM users WHERE id = ?").bind(session.userId).first();
      if (!u || !(await verifyPassword(u.pw_hash, String(b.password || "")))) return json({ error: "That password isn't right." }, 403);
      const { results } = await env.PSLE_DB.prepare("SELECT id FROM submissions WHERE user_id = ?").bind(u.id).all();
      for (const s of results || []) await deleteSubmissionData(env, s.id);
      await env.PSLE_DB.prepare("DELETE FROM credit_ledger WHERE user_id = ?").bind(u.id).run();
      await env.PSLE_DB.prepare("DELETE FROM concerns WHERE user_id = ?").bind(u.id).run();
      await env.PSLE_DB.prepare("DELETE FROM habits WHERE user_id = ?").bind(u.id).run();
      await env.PSLE_DB.prepare("DELETE FROM events WHERE user_id = ?").bind(u.id).run();
      await env.PSLE_DB.prepare("DELETE FROM users WHERE id = ?").bind(u.id).run();
      await env.PSLE_DATA.delete("session:" + session.token);
      return json({ ok: true });
    }
    if (pathname === "/api/topics" && method === "GET") {
      const { results } = await env.PSLE_DB.prepare("SELECT * FROM topics WHERE active = 1 ORDER BY sort_order IS NULL, sort_order ASC, created_at ASC").all();
      return json({ topics: results.map(rowToTopic) });
    }
    // ----- v1.1: progress, habit, streak preference, wizard events (pupils only) -----
    if (session.role === "user") {
      if (pathname === "/api/progress" && method === "GET") return json(await pupilProgress(env, session.userId));
      if (pathname === "/api/me/prefs" && method === "POST") {
        const b = await request.json().catch(() => ({}));
        await env.PSLE_DB.prepare("UPDATE users SET hide_streak = ? WHERE id = ?").bind(b.hideStreak ? 1 : 0, session.userId).run();
        return json({ ok: true, hideStreak: !!b.hideStreak });
      }
      if (pathname === "/api/habit" && method === "POST") {
        const b = await request.json().catch(() => ({}));
        const lens = String(b.lens || "");
        if (!LENS_KEYS.includes(lens)) return badRequest("Choose one of the four skills.");
        const row = await env.PSLE_DB.prepare("SELECT id, status, grade FROM submissions WHERE id = ? AND user_id = ?").bind(String(b.submissionId || ""), session.userId).first();
        const g = row && row.status === "complete" ? parseJson(row.grade, null) : null;
        const l = g && g.maturity && g.maturity.lenses[lens];
        if (!l) return badRequest("That composition has no Maturity & Finesse feedback to take a habit from.");
        await env.PSLE_DB.prepare("DELETE FROM habits WHERE user_id = ? AND met_submission IS NULL").bind(session.userId).run();
        await env.PSLE_DB.prepare("INSERT INTO habits (id, user_id, lens, text, base, from_submission, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .bind(uid(), session.userId, lens, cleanLine(g.maturity.try_next || l.comment, 400), RATING_N[l.rating] || 1, row.id, now()).run();
        return json({ ok: true });
      }
      if (pathname === "/api/habit" && method === "DELETE") { await env.PSLE_DB.prepare("DELETE FROM habits WHERE user_id = ? AND met_submission IS NULL").bind(session.userId).run(); return json({ ok: true }); }
      if (pathname === "/api/events" && method === "POST") {
        if (!(await rateLimit(env, "events", session.userId, 120, 3600))) return json({ ok: true });
        const b = await request.json().catch(() => ({}));
        const stepN = Number(b.step), step = Number.isInteger(stepN) && stepN >= 1 && stepN <= 4 ? stepN : 0, ref = String(b.ref || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 16);
        if (b.type === "wizard_step" && step && ref) await env.PSLE_DB.prepare("INSERT INTO events (id, user_id, type, step, ref, created_at) VALUES (?, ?, 'wizard_step', ?, ?, ?)").bind(uid(), session.userId, step, ref, now()).run();
        return json({ ok: true });
      }
    }
    // ----- compositions -----
    if (pathname === "/api/submissions" && method === "GET") {
      const { results } = await env.PSLE_DB.prepare("SELECT id, parent_id, topic_title, status, input_type, total_score, content_band, language_band, word_count, created_at, (CASE WHEN ext_shared = 1 AND ext_text IS NOT NULL THEN 1 ELSE 0 END) AS ext FROM submissions WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").bind(session.userId).all();
      return json({ submissions: results.map((r) => ({ id: r.id, parentId: r.parent_id || null, topic: r.topic_title, status: r.status, inputType: r.input_type, total: r.total_score, contentBand: r.content_band, languageBand: r.language_band, wordCount: r.word_count, createdAt: r.created_at, externalMarking: !!r.ext })) });
    }
    if (pathname === "/api/submissions" && method === "POST") return await createSubmission(request, env, session);

    const m = /^\/api\/submissions\/([0-9a-f-]{36})(?:\/([a-z-]+)(?:\/(\d+))?)?$/.exec(pathname);
    if (m) {
      const row = await loadSubmission(env, m[1]);
      if (!ownsOrAdmin(session, row)) return json({ error: "That composition wasn't found." }, 404);
      return await handleSubmissionRoute(request, env, session, row, m[2] || "", m[3] ? Number(m[3]) : null, method);
    }
    return json({ error: "Not found" }, 404);
  } catch (err) {
    console.error("Unhandled error", err && err.stack ? err.stack : err);
    return json({ error: "Something went wrong on our side. Please try again." }, 500);
  }
}

async function createSubmission(request, env, session) {
  if (!(await rateLimit(env, "submit", session.userId, 20, 3600))) return json({ error: "That's a lot of compositions in an hour. Please try again a little later." }, 429);
  const b = await request.json().catch(() => ({}));
  let inputType = b.inputType === "handwritten" ? "handwritten" : "typed";
  let topicId = null, title = "", pictures = [], parent = null, parentPicture = null;
  if (b.parentId && !(await redraftsAllowed(env))) return json({ error: "Your teacher has turned redrafts off for now." }, 403);
  if (b.parentId) { // v1.1: a redraft of one of the pupil's own marked compositions
    parent = await env.PSLE_DB.prepare("SELECT * FROM submissions WHERE id = ? AND user_id = ? AND status = 'complete'").bind(String(b.parentId), session.userId).first();
    if (!parent) return badRequest("You can only redraft one of your own marked compositions.");
    if ((await chainDepth(env, parent)) >= MAX_REDRAFTS) return badRequest("You have already redrafted this composition " + MAX_REDRAFTS + " times. Try a new topic, or keep your best version.");
    inputType = "typed"; topicId = parent.topic_id; title = parent.topic_title; pictures = parseJson(parent.pictures, []); parentPicture = parent.picture_used;
  } else if (b.topicId) {
    const t = await env.PSLE_DB.prepare("SELECT * FROM topics WHERE id = ? AND active = 1").bind(String(b.topicId)).first();
    if (!t) return badRequest("That topic isn't available any more.");
    topicId = t.id; title = t.title; pictures = sanitizePictures(parseJson(t.pictures, [])).map((p) => p.description);
  } else {
    title = scanVulgarity(cleanLine(b.customTopic, 140)).clean;
    if (!title) return badRequest("Please choose a topic or type your own.");
    pictures = sanitizePictures(b.customPictures).map((p) => p.description);
  }
  const pictureUsed = parent ? parentPicture : b.pictureUsed == null || b.pictureUsed === "" ? null : clampInt(b.pictureUsed, 1, Math.max(pictures.length, 1), null);
  const grading = await getGradingSettings(env);
  const id = uid(), t = now();
  let paragraphs = null, words = null, pages = 0;
  if (inputType === "typed") {
    paragraphs = splitParagraphs(String(b.text || "").slice(0, 20000));
    words = wordCountOfParagraphs(paragraphs);
    if (words < grading.minWords) return badRequest("Your composition is very short. Please write a little more before sending it for marking.");
    if (words > grading.maxWords) return badRequest("That's longer than the " + grading.maxWords + "-word limit. Please shorten it.");
    if (parent && changeRatio(parseJson(parent.paragraphs, []).join("\n\n"), paragraphs.join("\n\n")) < MIN_CHANGE) return badRequest("Change something first: improve a few sentences from the feedback, then send your redraft.");
  } else {
    if (!handwritingAvailable(env)) return badRequest("Reading handwriting isn't switched on yet. Please type your composition instead.");
    pages = clampInt(b.pages, 1, envInt(env, "MAX_PAGES", 4), 1);
  }
  await env.PSLE_DB.prepare("INSERT INTO submissions (id, user_id, topic_id, topic_title, pictures, picture_used, input_type, pages, status, paragraphs, word_count, created_at, updated_at, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'uploaded', ?, ?, ?, ?, ?)")
    .bind(id, session.userId, topicId, title, JSON.stringify(pictures), pictureUsed, inputType, pages, paragraphs ? JSON.stringify(paragraphs) : null, words, t, t, parent ? parent.id : null).run();
  return json({ id, status: "uploaded", pages, wordCount: words });
}

async function handleSubmissionRoute(request, env, session, row, action, page, method) {
  const admin = isAdmin(session);
  if (!action && method === "GET") return json({ submission: { ...rowToSubmission(row, { admin }), parentId: row.parent_id || null, redraftsLeft: Math.max(0, MAX_REDRAFTS - (await chainDepth(env, row))) }, imagesAvailable: await imagesAvailable(env, row.id) });
  if (!action && method === "DELETE") {
    if (["queued", "ocr", "needs_review", "grading"].includes(row.status)) await refundCredit(env, row.user_id, row.id, "deleted before marking finished");
    await deleteSubmissionData(env, row.id);
    return json({ ok: true });
  }
  if (admin && action !== "") return json({ error: "Use the admin tools for this." }, 403);

  if (action === "images" && page && method === "PUT") {
    if (row.input_type !== "handwritten" || row.status !== "uploaded") return badRequest("Photos can only be added before marking starts.");
    if (page < 1 || page > row.pages) return badRequest("That page number isn't part of this composition.");
    const mime = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!IMAGE_MIMES[mime]) return badRequest("Please upload a JPEG, PNG, WebP, HEIC photo or a PDF.");
    const maxBytes = envInt(env, "MAX_UPLOAD_MB", 8) * 1024 * 1024;
    const declared = Number(request.headers.get("content-length") || 0);
    if (declared > maxBytes) return json({ error: "That photo is too large (limit " + envInt(env, "MAX_UPLOAD_MB", 8) + " MB). Try a smaller one." }, 413);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength) return badRequest("That file was empty.");
    if (buf.byteLength > maxBytes) return json({ error: "That photo is too large (limit " + envInt(env, "MAX_UPLOAD_MB", 8) + " MB). Try a smaller one." }, 413);
    const others = await env.PSLE_DB.prepare("SELECT COALESCE(SUM(bytes), 0) AS n FROM submission_images WHERE submission_id = ? AND page_no <> ? AND deleted_at IS NULL").bind(row.id, page).first();
    if (Number(others.n) + buf.byteLength > 18 * 1024 * 1024) return json({ error: "The photos together are too large. Try smaller photos." }, 413);
    const key = uploadKey(row.id, page), t = now();
    await env.PSLE_UPLOADS.put(key, buf, { httpMetadata: { contentType: mime } });
    await env.PSLE_DB.prepare("INSERT INTO submission_images (id, submission_id, page_no, r2_key, mime, bytes, created_at, expires_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(submission_id, page_no) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, created_at = excluded.created_at, expires_at = excluded.expires_at, deleted_at = NULL")
      .bind(uid(), row.id, page, key, mime, buf.byteLength, t, t + envInt(env, "UPLOAD_TTL_HOURS", 24) * HOUR_MS).run();
    return json({ ok: true, page, bytes: buf.byteLength });
  }
  if (action === "image" && page && method === "GET") {
    const im = await env.PSLE_DB.prepare("SELECT r2_key, mime FROM submission_images WHERE submission_id = ? AND page_no = ? AND deleted_at IS NULL").bind(row.id, page).first();
    const obj = im ? await env.PSLE_UPLOADS.get(im.r2_key) : null;
    if (!obj) return json({ error: "That photo has been deleted (photos are kept for 24 hours)." }, 404);
    return new Response(obj.body, { headers: { "content-type": im.mime, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  }
  if (action === "start" && method === "POST") {
    if (row.status !== "uploaded") return json({ status: row.status });
    if (row.input_type === "handwritten") {
      const n = await env.PSLE_DB.prepare("SELECT COUNT(*) AS n FROM submission_images WHERE submission_id = ? AND deleted_at IS NULL").bind(row.id).first();
      if (Number(n.n) < row.pages) return badRequest("Please add all " + row.pages + " photo" + (row.pages === 1 ? "" : "s") + " first.");
      if (!handwritingAvailable(env)) return badRequest("Reading handwriting isn't switched on yet.");
    }
    const freeRedraft = !!row.parent_id && (await getRedraftCost(env)) === 0; // teacher setting; refunds only ever return a credit that was reserved
    if (!freeRedraft) {
      const r = await reserveCredit(env, row.user_id, row.id);
      if (!r.ok) return json({ error: "You need 1 credit to mark a composition.", needCredit: true }, 402);
    }
    await setStatus(env, row.id, "queued", { tries: 0, error_message: null });
    return json({ status: "queued", credits: await creditBalance(env, row.user_id) });
  }
  if (action === "advance" && method === "POST") return json(await advanceSubmission(env, row.id));
  if (action === "confirm-transcript" && method === "POST") {
    if (row.status !== "needs_review") return badRequest("This composition isn't waiting for a check.");
    const b = await request.json().catch(() => ({}));
    const paragraphs = splitParagraphs(String(b.text || "").slice(0, 20000));
    const words = wordCountOfParagraphs(paragraphs);
    const g = await getGradingSettings(env);
    if (words < g.minWords) return badRequest("The text looks too short. Please check it against your photo.");
    await setStatus(env, row.id, "grading", { paragraphs: JSON.stringify(paragraphs), word_count: words, tries: 0 });
    return json({ status: "grading" });
  }
  if (action === "retry-model" && method === "POST") {
    if (!row.grade || row.model_essay || !["complete", "modelling"].includes(row.status)) return badRequest("There's nothing to retry.");
    await setStatus(env, row.id, "modelling", { tries: 0, error_message: null, completed_at: null });
    return json(await advanceSubmission(env, row.id));
  }
  if (action === "concern" && method === "POST") {
    const b = await request.json().catch(() => ({}));
    const message = cleanLine(b.message, 800);
    if (message.length < 5) return badRequest("Please tell us a little about your concern.");
    if (!(await rateLimit(env, "concern", session.userId, 10, 3600))) return json({ error: "Please try again later." }, 429);
    await env.PSLE_DB.prepare("INSERT INTO concerns (id, submission_id, user_id, message, created_at) VALUES (?, ?, ?, ?, ?)").bind(uid(), row.id, session.userId, message, now()).run();
    return json({ ok: true });
  }
  return json({ error: "Not found" }, 404);
}
async function imagesAvailable(env, subId) {
  const r = await env.PSLE_DB.prepare("SELECT COUNT(*) AS n, MIN(expires_at) AS exp FROM submission_images WHERE submission_id = ? AND deleted_at IS NULL").bind(subId).first();
  return r && Number(r.n) > 0 ? { count: Number(r.n), expiresAt: r.exp } : null;
}

// ---------- admin ----------
async function handleAdmin(request, env, url, session) {
  const p = url.pathname.replace(/^\/api\/admin/, "");
  const method = request.method;
  const body = async () => request.json().catch(() => ({}));

  if (p === "/overview" && method === "GET") {
    const c = async (sql, ...a) => Number((await env.PSLE_DB.prepare(sql).bind(...a).first()).n);
    const byStatus = {};
    for (const r of (await env.PSLE_DB.prepare("SELECT status, COUNT(*) AS n FROM submissions GROUP BY status").all()).results || []) byStatus[r.status] = Number(r.n);
    return json({
      users: await c("SELECT COUNT(*) AS n FROM users"), submissions: byStatus,
      credits: { outstanding: await c("SELECT COALESCE(SUM(delta),0) AS n FROM credit_ledger") },
      openConcerns: await c("SELECT COUNT(*) AS n FROM concerns WHERE resolved = 0"),
      handwriting: handwritingAvailable(env),
      providers: buildAiCandidates(env, await getAiSettings(env)).map((x) => x.providerId + "/" + x.keyId),
    });
  }
  if (p === "/users" && method === "GET") {
    const q = "%" + cleanLine(url.searchParams.get("q") || "", 60).toLowerCase() + "%";
    const { results } = await env.PSLE_DB.prepare("SELECT u.id, u.email, u.display_name, u.created_at, u.last_login_at, (SELECT COALESCE(SUM(delta),0) FROM credit_ledger WHERE user_id = u.id) AS credits, (SELECT COUNT(*) FROM submissions WHERE user_id = u.id) AS subs FROM users u WHERE LOWER(u.email) LIKE ? OR LOWER(u.display_name) LIKE ? ORDER BY u.created_at DESC LIMIT 100").bind(q, q).all();
    return json({ users: results.map((r) => ({ id: r.id, email: r.email, name: r.display_name, createdAt: r.created_at, lastLoginAt: r.last_login_at, credits: Number(r.credits), submissions: Number(r.subs) })) });
  }
  let m = /^\/users\/([0-9a-f-]{36})\/(credits|password)$/.exec(p);
  if (m && method === "POST") {
    const user = await env.PSLE_DB.prepare("SELECT id FROM users WHERE id = ?").bind(m[1]).first();
    if (!user) return json({ error: "No such user." }, 404);
    const b = await body();
    if (m[2] === "credits") {
      const delta = clampInt(b.delta, -500, 500, 0);
      if (!delta) return badRequest("Enter a number of credits to add (or take away).");
      await ledgerAdd(env, { userId: user.id, delta, reason: "admin_adjust", note: cleanLine(b.note, 120) || "admin", key: "admin:" + uid() });
      return json({ credits: await creditBalance(env, user.id) });
    }
    const pw = String(b.password || "");
    if (pw.length < 8) return badRequest("The new password needs at least 8 characters.");
    await env.PSLE_DB.prepare("UPDATE users SET pw_hash = ? WHERE id = ?").bind(await hashPassword(pw), user.id).run();
    return json({ ok: true });
  }
  if (p === "/submissions" && method === "GET") {
    const status = url.searchParams.get("status") || "";
    const q = "%" + cleanLine(url.searchParams.get("q") || "", 60).toLowerCase() + "%";
    const { results } = await env.PSLE_DB.prepare("SELECT s.id, s.topic_title, s.status, s.input_type, s.total_score, s.marked_by, s.tries, s.error_message, s.created_at, u.email FROM submissions s LEFT JOIN users u ON u.id = s.user_id WHERE (? = '' OR s.status = ?) AND (LOWER(u.email) LIKE ? OR LOWER(s.topic_title) LIKE ?) ORDER BY s.created_at DESC LIMIT 100").bind(status, status, q, q).all();
    return json({ submissions: results.map((r) => ({ id: r.id, topic: r.topic_title, status: r.status, inputType: r.input_type, total: r.total_score, markedBy: r.marked_by, tries: r.tries, error: r.error_message, createdAt: r.created_at, email: r.email })) });
  }
  if (p === "/external-prompt" && method === "GET") {
    const gs = await getGradingSettings(env);
    return json({ prompt: buildExternalPrompt(gs), blankInput: EXTERNAL_BLANK_INPUT, hardCapWords: gs.hardCapWords, softCapWords: gs.softCapWords });
  }
  m = /^\/submissions\/([0-9a-f-]{36})(?:\/(retry|external-prompt|external-marking))?$/.exec(p);
  if (m) {
    const row = await loadSubmission(env, m[1]);
    if (!row) return json({ error: "No such composition." }, 404);
    if (!m[2] && method === "GET") return json({ submission: rowToSubmission(row, { admin: true }), imagesAvailable: await imagesAvailable(env, row.id) });
    if (m[2] === "external-prompt" && method === "GET") {
      const paragraphs = parseJson(row.paragraphs, []);
      if (!paragraphs.length) return badRequest("This composition has no text yet (handwriting has not been read).");
      const sub = { ...row, paragraphs, pictures: parseJson(row.pictures, []) };
      return json({ prompt: buildExternalPromptFor(sub, await getGradingSettings(env)) });
    }
    if (m[2] === "external-marking" && method === "POST") {
      const b = await body();
      const text = String(b.text == null ? "" : b.text).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
      if (text.length < 20) return badRequest("Please paste the external AI's marking (at least a few lines).");
      if (text.length > 30000) return badRequest("That's too long (limit 30,000 characters). Please trim it.");
      const num = (v, hi, label) => { if (v === null || v === undefined || v === "") return { ok: true, v: null }; const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= hi ? { ok: true, v: n } : { ok: false, label }; };
      const tot = num(b.total, 36, "total (0-36)"), con = num(b.content, 18, "Content (0-18)"), lan = num(b.language, 18, "Language & Organisation (0-18)");
      for (const x of [tot, con, lan]) if (!x.ok) return badRequest("Please enter a whole number for " + x.label + ", or leave it empty.");
      let total = tot.v;
      if (total === null && con.v !== null && lan.v !== null) total = con.v + lan.v;
      if (tot.v !== null && con.v !== null && lan.v !== null && tot.v !== con.v + lan.v) return badRequest("Content + Language & Organisation must add up to the total.");
      await env.PSLE_DB.prepare("UPDATE submissions SET ext_source = ?, ext_text = ?, ext_total = ?, ext_content = ?, ext_language = ?, ext_shared = ?, ext_at = ? WHERE id = ?")
        .bind(cleanLine(b.source, 60) || "External AI", text, total, con.v, lan.v, b.share === false ? 0 : 1, now(), row.id).run();
      return json({ ok: true, shared: b.share !== false });
    }
    if (m[2] === "external-marking" && method === "DELETE") {
      await env.PSLE_DB.prepare("UPDATE submissions SET ext_source = NULL, ext_text = NULL, ext_total = NULL, ext_content = NULL, ext_language = NULL, ext_shared = 0, ext_at = NULL WHERE id = ?").bind(row.id).run();
      return json({ ok: true });
    }
    if (m[2] === "retry" && method === "POST") {
      // A failed composition was already refunded, so a retry is free for the user (and cannot refund twice).
      const stage = row.grade ? "modelling" : nextStageFor(row) === "ocr" ? "ocr" : "grading";
      if (!["failed", "queued", "ocr", "grading", "modelling"].includes(row.status)) return badRequest("This composition isn't stuck.");
      if (stage === "ocr" && !(await imagesAvailable(env, row.id))) return badRequest("The photos have been deleted (24 hours), so handwriting can't be read again. Ask the user to re-upload.");
      await env.PSLE_DB.prepare("UPDATE submissions SET lock_until = NULL WHERE id = ?").bind(row.id).run();
      await setStatus(env, row.id, stage, { tries: 0, error_message: null });
      return json(await advanceSubmission(env, row.id));
    }
  }
  if (p === "/topics" && method === "GET") {
    const { results } = await env.PSLE_DB.prepare("SELECT * FROM topics ORDER BY sort_order IS NULL, sort_order ASC, created_at ASC").all();
    return json({ topics: results.map(rowToTopic) });
  }
  if (p === "/topic-images" && method === "POST") {
    const mime = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!TOPIC_IMAGE_MIMES.includes(mime)) return badRequest("Please upload a JPEG, PNG or WebP picture.");
    if (Number(request.headers.get("content-length") || 0) > MAX_TOPIC_IMAGE_BYTES) return json({ error: "That picture is too large (limit 3 MB)." }, 413);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength) return badRequest("That file was empty.");
    if (buf.byteLength > MAX_TOPIC_IMAGE_BYTES) return json({ error: "That picture is too large (limit 3 MB)." }, 413);
    if (!looksLikeImage(buf, mime)) return badRequest("That file doesn't look like a " + mime.split("/")[1].toUpperCase() + " picture.");
    const id = uid().replace(/-/g, "");
    await env.PSLE_UPLOADS.put(topicImageKey(id), buf, { httpMetadata: { contentType: mime } });
    return json({ id });
  }
  if (p === "/topics" && method === "POST") {
    const b = await body();
    const title = cleanLine(b.title, 100), pictures = sanitizePictures(b.pictures);
    if (!title) return badRequest("A topic needs a title.");
    if (!pictures.length) return badRequest("Add at least one picture description (the AI reads the description).");
    const id = "t-" + uid().slice(0, 8), t = now();
    const max = await env.PSLE_DB.prepare("SELECT COALESCE(MAX(sort_order), 0) AS n FROM topics").first();
    await env.PSLE_DB.prepare("INSERT INTO topics (id, title, tags, pictures, active, sort_order, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)").bind(id, title, JSON.stringify((Array.isArray(b.tags) ? b.tags : []).map((x) => cleanLine(x, 30)).filter(Boolean).slice(0, 6)), JSON.stringify(pictures), Number(max.n) + 1, t).run();
    return json({ id });
  }
  m = /^\/topics\/([A-Za-z0-9-]{1,40})$/.exec(p);
  if (m && method === "PUT") {
    const b = await body();
    const title = cleanLine(b.title, 100), pictures = sanitizePictures(b.pictures);
    if (!title || !pictures.length) return badRequest("A topic needs a title and at least one picture description.");
    const old = await env.PSLE_DB.prepare("SELECT pictures FROM topics WHERE id = ?").bind(m[1]).first();
    await env.PSLE_DB.prepare("UPDATE topics SET title = ?, tags = ?, pictures = ?, active = ? WHERE id = ?").bind(title, JSON.stringify((Array.isArray(b.tags) ? b.tags : []).map((x) => cleanLine(x, 30)).filter(Boolean).slice(0, 6)), JSON.stringify(pictures), b.active === false ? 0 : 1, m[1]).run();
    if (old) await dropRemovedTopicImages(env, parseJson(old.pictures, []), pictures);
    return json({ ok: true });
  }
  if (m && method === "DELETE") {
    // topics are switched off rather than removed, so past compositions keep their topic text
    await env.PSLE_DB.prepare("UPDATE topics SET active = 0 WHERE id = ?").bind(m[1]).run();
    return json({ ok: true });
  }
  if (p === "/settings" && method === "GET") {
    const ai = await getAiSettings(env);
    return json({
      signupBonus: await getSignupBonus(env), redraftCost: await getRedraftCost(env), redraftEnabled: await redraftsAllowed(env), mascot: await mascotOn(env), grading: await getGradingSettings(env),
      ai: { geminiModel: ai.geminiModel, groqModel: ai.groqModel, openRouterModel: ai.openRouterModel, allowed: [...ai.allowed] },
      defaults: { geminiModel: DEFAULT_GEMINI_MODEL, groqModel: DEFAULT_GROQ_MODEL, openRouterModel: DEFAULT_OPENROUTER_MODEL, grading: DEFAULT_GRADING_SETTINGS },
    });
  }
  if (p === "/settings" && method === "POST") {
    const b = await body();
    if (b.signupBonus !== undefined) await setConfig(env, "signup_bonus", String(clampInt(b.signupBonus, 0, 50, DEFAULT_SIGNUP_BONUS)));
    if (b.redraftEnabled !== undefined) await setConfig(env, "redraft_enabled", b.redraftEnabled ? "1" : "0");
    if (b.mascot !== undefined) await setConfig(env, "mascot_enabled", b.mascot ? "1" : "0");
    if (b.redraftCost !== undefined) await setConfig(env, "redraft_cost", String(clampInt(b.redraftCost, 0, 1, DEFAULT_REDRAFT_COST)));
    if (b.grading) {
      const g = b.grading;
      const next = { hardCapWords: clampInt(g.hardCapWords, 20, 400, DEFAULT_GRADING_SETTINGS.hardCapWords), softCapWords: clampInt(g.softCapWords, 20, 600, DEFAULT_GRADING_SETTINGS.softCapWords), minWords: clampInt(g.minWords, 5, 200, DEFAULT_GRADING_SETTINGS.minWords), maxWords: clampInt(g.maxWords, 200, 3000, DEFAULT_GRADING_SETTINGS.maxWords) };
      await setConfig(env, "grading_settings", JSON.stringify(next));
    }
    if (b.ai) {
      const a = b.ai;
      if (a.geminiModel !== undefined) { const v = cleanLine(a.geminiModel, 80); if (v && !/^[A-Za-z0-9._-]+$/.test(v)) return badRequest("That Gemini model name has odd characters."); await setConfig(env, "model_gemini", v); }
      if (a.groqModel !== undefined) { const v = cleanLine(a.groqModel, 80); if (v && !/^[A-Za-z0-9._\/:-]+$/.test(v)) return badRequest("That Groq model name has odd characters."); await setConfig(env, "model_groq", v); }
      if (a.openRouterModel !== undefined) {
        const v = cleanLine(a.openRouterModel, 80);
        if (v && !isFreeOpenRouterModel(v)) return badRequest("OpenRouter is limited to free models here (openrouter/free or a name ending in :free).");
        await setConfig(env, "model_openrouter", v);
      }
      if (Array.isArray(a.allowed)) {
        const allowed = a.allowed.filter((x) => PROVIDER_IDS.includes(x));
        if (!allowed.length) return badRequest("Keep at least one AI provider switched on.");
        await setConfig(env, "ai_allowed", JSON.stringify(allowed));
      }
    }
    return json({ ok: true });
  }
  if ((p === "/analytics" || p === "/analytics.csv") && method === "GET") {
    const days = clampInt(url.searchParams.get("days"), 7, 365, 90);
    const d = await analyticsData(env, days);
    if (p === "/analytics.csv") return new Response(analyticsCsv(d.analytics), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="plain-ink-lab-analytics.csv"', "cache-control": "no-store" } });
    return json({ ...d, badges: BADGES.map((b) => ({ id: b.id, name: b.name })), areaKeys: AREA_KEYS });
  }
  m = /^\/pupil-progress\/([0-9a-f-]{36})$/.exec(p);
  if (m && method === "GET") return json(await pupilProgress(env, m[1]));
  if (p === "/ai-health" && method === "GET") {
    const rows = await loadAiStats(env);
    return json({ stats: summariseAiStats(rows), live: liveAiHealth(), configured: buildAiCandidates(env, await getAiSettings(env)).map((x) => ({ provider: x.providerId, key: x.keyId, vision: x.capabilities.vision })) });
  }
  if (p === "/concerns" && method === "GET") {
    const { results } = await env.PSLE_DB.prepare("SELECT c.id, c.submission_id, c.message, c.resolved, c.created_at, u.email FROM concerns c LEFT JOIN users u ON u.id = c.user_id ORDER BY c.resolved ASC, c.created_at DESC LIMIT 100").all();
    return json({ concerns: results.map((r) => ({ id: r.id, submissionId: r.submission_id, message: r.message, resolved: !!r.resolved, createdAt: r.created_at, email: r.email })) });
  }
  m = /^\/concerns\/([0-9a-f-]{36})\/resolve$/.exec(p);
  if (m && method === "POST") { await env.PSLE_DB.prepare("UPDATE concerns SET resolved = 1 WHERE id = ?").bind(m[1]).run(); return json({ ok: true }); }
  return json({ error: "Not found" }, 404);
}
