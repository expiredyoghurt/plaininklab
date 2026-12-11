// Test helper: D1 + KV + R2 stand-ins. D1 is REAL SQLite (node:sqlite, Node 22+), same approach as Just a Chit-Chat v8.0.4.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import worker from "../src/index.js";
export { worker };

export const results = [];
export function check(label, cond, extra) {
  results.push(!!cond);
  console.log((cond ? "PASS  " : "FAIL  ") + label + (cond || extra === undefined ? "" : "  -> " + (typeof extra === "string" ? extra : JSON.stringify(extra))));
}
export function summary(name) {
  const failed = results.filter((x) => !x).length;
  console.log("\n" + name + ": " + results.filter(Boolean).length + " passed, " + failed + " failed");
  if (failed) process.exit(1);
}
const clean = (p) => p.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));
class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = clean(p); return this; }
  async run() { const r = this.db.prepare(this.sql).run(...this.params); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
  async first() { const r = this.db.prepare(this.sql).get(...this.params); return r ? { ...r } : null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.params).map((r) => ({ ...r })) }; }
  _sync() { return this.db.prepare(this.sql).run(...this.params); }
}
export function makeEnv(extra, config) {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const kv = new Map();
  const r2 = new Map(); // key -> { buf, uploaded }
  const D1 = {
    prepare: (sql) => new Stmt(db, sql),
    async batch(stmts) { db.exec("BEGIN"); try { for (const s of stmts) s._sync(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } return stmts.map(() => ({ success: true })); },
    _raw: db,
  };
  const R2 = {
    async put(key, buf, opts) { r2.set(key, { buf: Buffer.from(buf), uploaded: new Date(), meta: opts && opts.httpMetadata }); },
    async get(key) { const o = r2.get(key); return o ? { body: o.buf, httpMetadata: o.meta, arrayBuffer: async () => o.buf.buffer.slice(o.buf.byteOffset, o.buf.byteOffset + o.buf.byteLength) } : null; },
    async delete(key) { r2.delete(key); },
    async list({ prefix }) { return { objects: [...r2.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, uploaded: o.uploaded })) }; },
  };
  const env = { PSLE_DB: D1, PSLE_DATA: { async get(k) { return kv.get(k) ?? null; }, async put(k, v) { kv.set(k, v); }, async delete(k) { kv.delete(k); } }, PSLE_UPLOADS: R2, ...(extra || {}) };
  for (const [k, v] of Object.entries(config || {})) db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(k, v);
  env._kv = kv; env._r2 = r2;
  return env;
}
export const sql = (env) => env.PSLE_DB._raw;

export async function call(env, path, { method = "GET", token, body, raw, mime, ip } = {}) {
  const headers = {};
  if (token) headers.authorization = "Bearer " + token;
  if (ip) headers["cf-connecting-ip"] = ip;
  let payload;
  if (raw !== undefined) { headers["content-type"] = mime || "application/octet-stream"; payload = raw; }
  else if (method !== "GET" && method !== "HEAD") { headers["content-type"] = "application/json"; payload = typeof body === "string" ? body : JSON.stringify(body || {}); }
  const pending = [];
  const res = await worker.fetch(new Request("https://psle.example.sg" + path, { method, headers, body: payload }), env, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  return { status: res.status, data, text, headers: res.headers };
}
// make the app's short pauses instant (anything <= 5 s); the long request timeouts are left alone
const realST = globalThis.setTimeout;
export function fastSleep() { globalThis.setTimeout = (fn, ms, ...a) => realST(fn, ms <= 5000 ? 0 : ms, ...a); }
const realLog = console.log;
export function quietAi() { console.log = (...a) => { if (typeof a[0] === "string" && (a[0].startsWith("[ai-attempt]") || a[0].startsWith("[pipeline]"))) return; realLog(...a); }; console.error = () => {}; }

// v1.6: pupils sign up with a class code and a username. Tests still think in "emails": the part before the @ becomes the username.
export const TEST_CLASS_CODE = "TEST23";
export const usernameOf = (email) => String(email).split("@")[0].toLowerCase().replace(/[^a-z0-9._-]/g, "").padEnd(3, "x").slice(0, 20);
export function ensureTestClass(env) {
  const db = sql(env);
  if (!db.prepare("SELECT 1 FROM classes WHERE code = ?").get(TEST_CLASS_CODE)) db.prepare("INSERT INTO classes (id, name, code, archived, created_at) VALUES (?, ?, ?, 0, ?)").run("11111111-1111-4111-8111-111111111111", "Test Class", TEST_CLASS_CODE, Date.now());
  return "11111111-1111-4111-8111-111111111111";
}
export async function signup(env, email, extra) {
  ensureTestClass(env);
  const r = await call(env, "/api/signup", { method: "POST", body: { username: usernameOf(email), classCode: TEST_CLASS_CODE, password: "password123", displayName: "Mei Lin", consent: true, ...(extra || {}) } });
  return r;
}
