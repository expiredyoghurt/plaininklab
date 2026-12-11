/**
 * AI layer - the same provider-aware reliability design as Just a Chit-Chat v7.2 / v8.0.4, made generic so any
 * stage (read handwriting, grade, write the model essay) can use it.
 *
 *   - AiError taxonomy (rate limit, overload, timeout, network, auth, model-not-found, invalid request,
 *     context-too-long, content-policy, malformed response) - never a raw provider error reaches a user.
 *   - provider registry: Gemini (x2 keys, the only vision provider) -> Groq (x2) -> OpenRouter free (x2) -> Workers AI.
 *   - per provider+model+key health and cooldown (in-memory, per isolate), one in-place retry for transient failures.
 *   - durable hour-by-hour statistics in D1 (ai_stats), written after the response has gone.
 *
 * Differences from Chitchat: there is NO offline rule-based fallback. A composition mark that is made up by a rule
 * of thumb would be misleading in a paid product, so when every provider fails the stage simply stays pending and
 * is retried (by the pupil's page, then by the scheduled job) - see advanceSubmission in index.js.
 */

export const AI_ERROR = {
  RATE_LIMIT: "rate_limit",
  OVERLOADED: "overloaded",
  TIMEOUT: "timeout",
  NETWORK: "network",
  AUTH: "auth",
  MODEL_NOT_FOUND: "model_not_found",
  INVALID_REQUEST: "invalid_request",
  CONTEXT_TOO_LONG: "context_too_long",
  CONTENT_POLICY: "content_policy",
  MALFORMED_RESPONSE: "malformed_response",
  UNKNOWN: "unknown",
};
const AI_RETRY_IN_PLACE = new Set([AI_ERROR.RATE_LIMIT, AI_ERROR.OVERLOADED, AI_ERROR.TIMEOUT, AI_ERROR.NETWORK]);
const AI_COOLDOWN_CATEGORIES = new Set([AI_ERROR.RATE_LIMIT, AI_ERROR.OVERLOADED, AI_ERROR.AUTH, AI_ERROR.MODEL_NOT_FOUND, AI_ERROR.INVALID_REQUEST]);
const AI_COOLDOWN_BASE_MS = {
  [AI_ERROR.RATE_LIMIT]: 20_000,
  [AI_ERROR.OVERLOADED]: 5_000,
  [AI_ERROR.AUTH]: 30 * 60_000,
  [AI_ERROR.MODEL_NOT_FOUND]: 60 * 60_000,
  [AI_ERROR.INVALID_REQUEST]: 15 * 60_000,
};
const AI_COOLDOWN_MAX_MS = {
  [AI_ERROR.RATE_LIMIT]: 10 * 60_000,
  [AI_ERROR.OVERLOADED]: 5 * 60_000,
  [AI_ERROR.AUTH]: 6 * 60 * 60_000,
  [AI_ERROR.MODEL_NOT_FOUND]: 24 * 60 * 60_000,
  [AI_ERROR.INVALID_REQUEST]: 2 * 60 * 60_000,
};

export class AiError extends Error {
  constructor(category, message, opts) {
    super(message);
    this.name = "AiError";
    this.category = category;
    this.statusCode = (opts && opts.statusCode) || null;
    this.retryAfterMs = (opts && opts.retryAfterMs) || null;
  }
}

function parseRetryAfterMs(v) {
  if (!v) return null;
  const s = Number(v);
  if (isFinite(s) && s >= 0) return s * 1000;
  const d = Date.parse(v);
  return isNaN(d) ? null : Math.max(0, d - Date.now());
}

export function classifyHttpError(providerId, status, bodyText, retryAfterHeader) {
  const text = (bodyText || "").toLowerCase();
  const snippet = (bodyText || "").slice(0, 300);
  if (status === 429) return new AiError(AI_ERROR.RATE_LIMIT, `${providerId}: rate limited (429)`, { statusCode: status, retryAfterMs: parseRetryAfterMs(retryAfterHeader) });
  if (status === 401 || status === 403) return new AiError(AI_ERROR.AUTH, `${providerId}: auth failure (${status})`, { statusCode: status });
  if (status === 404) return new AiError(AI_ERROR.MODEL_NOT_FOUND, `${providerId}: model not found (404)`, { statusCode: status });
  if (status >= 500) return new AiError(AI_ERROR.OVERLOADED, `${providerId}: provider overloaded (${status})`, { statusCode: status });
  if (status === 400 || status === 422) {
    if (/context.?length|token.?limit|maximum context|too many tokens|input is too long/.test(text)) return new AiError(AI_ERROR.CONTEXT_TOO_LONG, `${providerId}: context/token limit exceeded`, { statusCode: status });
    if (/content polic|safety|blocked|flagged|harassment|hate speech/.test(text)) return new AiError(AI_ERROR.CONTENT_POLICY, `${providerId}: content rejected by provider`, { statusCode: status });
    return new AiError(AI_ERROR.INVALID_REQUEST, `${providerId}: invalid request (${status}) ${snippet}`, { statusCode: status });
  }
  return new AiError(AI_ERROR.UNKNOWN, `${providerId}: HTTP ${status} ${snippet}`, { statusCode: status });
}
export function classifyThrownError(providerId, err) {
  if (err instanceof AiError) return err;
  if (err && err.name === "AbortError") return new AiError(AI_ERROR.TIMEOUT, `${providerId}: request timed out`);
  if (err instanceof TypeError) return new AiError(AI_ERROR.NETWORK, `${providerId}: network error - ${err.message}`);
  return new AiError(AI_ERROR.UNKNOWN, `${providerId}: ${(err && err.message) || String(err)}`);
}

// Turns model text into an object. `validate` (optional) checks the SHAPE and throws AiError(MALFORMED) so a reply that
// is valid JSON but the wrong shape moves on to the next provider instead of being stored.
export function extractJson(text, validate) {
  let parsed;
  try {
    const cleaned = String(text).trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/, "");
    parsed = JSON.parse(cleaned);
  } catch (e) {
    throw new AiError(AI_ERROR.MALFORMED_RESPONSE, "response was not valid JSON");
  }
  return validate ? validate(parsed) : parsed;
}

// ---- Models (admin can change them in Settings > AI; defaults mirror Chitchat) ----
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
// Used automatically, in order, only while the teacher has NOT chosen a Gemini model and the default answers "model not found"
// (Google retires and restricts models; gemini-2.5-flash, the old default, is now limited to accounts that already used it).
export const GEMINI_FALLBACK_MODELS = ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"];
const geminiMissing = new Set(); // models that answered "not found" in this isolate: skipped next time
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
export const DEFAULT_OPENROUTER_MODEL = "openrouter/free";
export const __resetGeminiMissingForTests = () => geminiMissing.clear();
export const WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const PROVIDER_IDS = ["gemini", "groq", "openrouter", "workers-ai"];
export function isFreeOpenRouterModel(id) {
  const m = String(id || "").trim();
  return m === "openrouter/free" || /:free$/.test(m);
}

const AI_MAX_OUTPUT_TOKENS = 8000;
const AI_ATTEMPT_PAUSE_MS = 350;
const AI_PASS_RETRY_PAUSE_MS = 3000;
const AI_INPLACE_BACKOFF_BASE_MS = 400;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backoffWithJitter = (i, base) => {
  const exp = base * Math.pow(2, i);
  return exp + Math.random() * exp * 0.5;
};

// ---- Health tracking (per provider+model+key), per isolate - see Chitchat v7.2 for the reasoning ----
const aiHealth = new Map();
export function __resetAiHealthForTests() { aiHealth.clear(); }
const aiHealthKey = (p, m, k) => p + "::" + m + "::" + k;
const getAiHealth = (key) => aiHealth.get(key) || { consecutiveFailures: 0, cooldownUntil: 0, lastSuccessAt: 0, lastFailureAt: 0, lastFailureCategory: null, lastLatencyMs: null };
const isAiCoolingDown = (key) => { const h = aiHealth.get(key); return !!h && h.cooldownUntil > Date.now(); };
function recordAiSuccess(key, latencyMs) {
  const prev = getAiHealth(key);
  aiHealth.set(key, { consecutiveFailures: 0, cooldownUntil: 0, lastSuccessAt: Date.now(), lastFailureAt: prev.lastFailureAt, lastFailureCategory: prev.lastFailureCategory, lastLatencyMs: latencyMs });
}
function recordAiFailure(key, aiErr) {
  const prev = getAiHealth(key);
  const consecutiveFailures = prev.consecutiveFailures + 1;
  let cooldownMs = 0;
  if (AI_COOLDOWN_CATEGORIES.has(aiErr.category)) {
    const base = AI_COOLDOWN_BASE_MS[aiErr.category] || 5_000;
    const max = AI_COOLDOWN_MAX_MS[aiErr.category] || 10 * 60_000;
    cooldownMs = Math.min(base * Math.pow(2, consecutiveFailures - 1), max);
    if (aiErr.retryAfterMs) cooldownMs = Math.max(cooldownMs, Math.min(aiErr.retryAfterMs, max));
  }
  aiHealth.set(key, { consecutiveFailures, cooldownUntil: cooldownMs ? Date.now() + cooldownMs : 0, lastSuccessAt: prev.lastSuccessAt, lastFailureAt: Date.now(), lastFailureCategory: aiErr.category, lastLatencyMs: prev.lastLatencyMs });
}
export function liveAiHealth() {
  return [...aiHealth.entries()].map(([k, h]) => {
    const [provider, model, key] = k.split("::");
    return { provider, model, key, ...h, coolingDown: h.cooldownUntil > Date.now() };
  });
}
function logAiAttempt(entry) {
  try { console.log("[ai-attempt] " + JSON.stringify(entry)); } catch (e) { /* logging must never break marking */ }
}

// ---- Durable statistics (hour buckets in D1) - metric names documented in schema.sql ----
const HOUR_MS = 3600000;
const pendingAiStats = new Map();
export function noteAiStat(metric, n, ts) {
  const key = Math.floor((ts || Date.now()) / HOUR_MS) + "|" + metric;
  pendingAiStats.set(key, (pendingAiStats.get(key) || 0) + (n || 1));
}
export function __resetAiStatsForTests() { pendingAiStats.clear(); }
export async function flushAiStats(env) {
  if (!pendingAiStats.size) return;
  const entries = [...pendingAiStats.entries()];
  pendingAiStats.clear();
  try {
    const stmts = entries.map(([k, n]) => {
      const i = k.indexOf("|");
      return env.PSLE_DB.prepare("INSERT INTO ai_stats (bucket, metric, n) VALUES (?, ?, ?) ON CONFLICT(bucket, metric) DO UPDATE SET n = n + excluded.n").bind(Number(k.slice(0, i)), k.slice(i + 1), n);
    });
    for (let i = 0; i < stmts.length; i += 40) await env.PSLE_DB.batch(stmts.slice(i, i + 40));
  } catch (e) {
    console.log("[ai-stats] could not save counts: " + (e && e.message ? e.message : e)); // statistics must never break marking
  }
}
export async function loadAiStats(env, now) {
  const since = Math.floor(((now || Date.now()) - 7 * 24 * HOUR_MS) / HOUR_MS);
  const { results } = await env.PSLE_DB.prepare("SELECT bucket, metric, n FROM ai_stats WHERE bucket >= ?").bind(since).all();
  return results || [];
}
export function summariseAiStats(rows, now) {
  const nowB = Math.floor((now || Date.now()) / HOUR_MS);
  const windows = { h24: 24, d7: 24 * 7 };
  const out = { windows: {}, providers: {} };
  for (const [name, hours] of Object.entries(windows)) {
    const graded = {};
    let total = 0;
    for (const r of rows) {
      if (r.bucket <= nowB - hours) continue;
      if (r.metric.startsWith("u.")) { graded[r.metric.slice(2)] = (graded[r.metric.slice(2)] || 0) + r.n; total += r.n; }
    }
    out.windows[name] = { total, graded };
  }
  for (const r of rows) {
    if (r.bucket <= nowB - 24 * 7) continue;
    const m = /^a\.([a-z-]+)\.(ok|fail)$/.exec(r.metric);
    if (m) { const p = (out.providers[m[1]] = out.providers[m[1]] || { ok: 0, fail: 0, reasons: {} }); p[m[2]] += r.n; }
    const f = /^f\.([a-z-]+)\.([a-z_]+)$/.exec(r.metric);
    if (f) { const p = (out.providers[f[1]] = out.providers[f[1]] || { ok: 0, fail: 0, reasons: {} }); p.reasons[f[2]] = (p.reasons[f[2]] || 0) + r.n; }
  }
  return out;
}

// ---- Providers ----
async function callGemini(model, prompts, apiKey, signal) {
  const tries = (model === DEFAULT_GEMINI_MODEL ? [model, ...GEMINI_FALLBACK_MODELS] : [model]).filter((m) => !geminiMissing.has(m));
  let last = new AiError(AI_ERROR.MODEL_NOT_FOUND, "gemini: no model available");
  for (const m of tries.length ? tries : [model]) {
    try { return await callGeminiOnce(m, prompts, apiKey, signal); }
    catch (e) { last = e; if (!(e instanceof AiError && e.category === AI_ERROR.MODEL_NOT_FOUND)) throw e; if (model === DEFAULT_GEMINI_MODEL) geminiMissing.add(m); }
  }
  throw last;
}
async function callGeminiOnce(model, prompts, apiKey, signal) {
  const parts = [];
  for (const im of prompts.images || []) parts.push({ inline_data: { mime_type: im.mimeType, data: im.base64 } });
  parts.push({ text: prompts.user });
  let resp;
  try {
    resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompts.system }] },
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", temperature: prompts.temperature ?? 0.3, maxOutputTokens: AI_MAX_OUTPUT_TOKENS + 4096 },
      }),
      signal,
    });
  } catch (e) { throw classifyThrownError("gemini", e); }
  if (!resp.ok) {
    const bodyText = await resp.text().catch(() => "");
    console.error("Gemini API error", resp.status, bodyText.slice(0, 500));
    throw classifyHttpError("gemini", resp.status, bodyText, resp.headers.get("retry-after"));
  }
  const data = await resp.json();
  if (data && data.promptFeedback && data.promptFeedback.blockReason) throw new AiError(AI_ERROR.CONTENT_POLICY, "gemini: prompt blocked (" + data.promptFeedback.blockReason + ")");
  const cand = data.candidates && data.candidates[0];
  if (cand && cand.finishReason && /SAFETY|PROHIBITED_CONTENT|BLOCKLIST/.test(cand.finishReason)) throw new AiError(AI_ERROR.CONTENT_POLICY, "gemini: content rejected by provider (" + cand.finishReason + ")");
  const text = cand && cand.content && cand.content.parts && cand.content.parts.map((p) => p.text || "").join("");
  if (!text) throw new AiError(AI_ERROR.MALFORMED_RESPONSE, "gemini: empty response");
  return extractJson(text, prompts.validate);
}

async function callOpenAiCompatible(providerId, url, extraHeaders, body, prompts, signal) {
  let resp;
  try {
    resp = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...extraHeaders }, body: JSON.stringify(body), signal });
  } catch (e) { throw classifyThrownError(providerId, e); }
  if (!resp.ok) {
    const bodyText = await resp.text().catch(() => "");
    console.error(providerId + " API error", resp.status, bodyText.slice(0, 500));
    throw classifyHttpError(providerId, resp.status, bodyText, resp.headers.get("retry-after"));
  }
  const data = await resp.json();
  if (data && data.error) {
    const msg = String(data.error.message || data.error.code || "").toLowerCase();
    if (/rate limit|429/.test(msg)) throw new AiError(AI_ERROR.RATE_LIMIT, providerId + ": upstream rate limited");
    if (/no.*available|no endpoints|model.*not.*found/.test(msg)) throw new AiError(AI_ERROR.MODEL_NOT_FOUND, providerId + ": upstream model unavailable");
    throw new AiError(AI_ERROR.OVERLOADED, providerId + ": upstream error - " + (data.error.message || "unknown"));
  }
  const choice = data.choices && data.choices[0];
  if (choice && choice.finish_reason === "content_filter") throw new AiError(AI_ERROR.CONTENT_POLICY, providerId + ": content rejected by provider");
  const text = choice && choice.message && choice.message.content;
  if (!text) throw new AiError(AI_ERROR.MALFORMED_RESPONSE, providerId + ": empty response");
  return extractJson(text, prompts.validate);
}
const callGroq = (model, prompts, apiKey, signal) =>
  callOpenAiCompatible("groq", "https://api.groq.com/openai/v1/chat/completions", { authorization: "Bearer " + apiKey },
    { model, messages: [{ role: "system", content: prompts.system }, { role: "user", content: prompts.user }], response_format: { type: "json_object" }, reasoning_effort: "low", temperature: prompts.temperature ?? 0.3, max_completion_tokens: AI_MAX_OUTPUT_TOKENS }, prompts, signal);
const callOpenRouter = (model, prompts, apiKey, signal) =>
  callOpenAiCompatible("openrouter", "https://openrouter.ai/api/v1/chat/completions", { authorization: "Bearer " + apiKey, "HTTP-Referer": "https://plain-ink-lab.example", "X-Title": "PSLE Composition Coach" },
    { model, messages: [{ role: "system", content: prompts.system }, { role: "user", content: prompts.user }], response_format: { type: "json_object" }, temperature: prompts.temperature ?? 0.3, max_tokens: AI_MAX_OUTPUT_TOKENS }, prompts, signal);
async function callWorkersAI(env, prompts) {
  let result;
  try {
    result = await env.AI.run(WORKERS_AI_MODEL, { messages: [{ role: "system", content: prompts.system }, { role: "user", content: prompts.user }], response_format: { type: "json_object" }, temperature: prompts.temperature ?? 0.3, max_tokens: AI_MAX_OUTPUT_TOKENS });
  } catch (e) {
    console.error("Workers AI call error", e && e.message);
    const msg = String((e && e.message) || e || "").toLowerCase();
    if (/rate limit|429/.test(msg)) throw new AiError(AI_ERROR.RATE_LIMIT, "workers-ai: rate limited");
    if (/not found|unknown model|400.*model/.test(msg)) throw new AiError(AI_ERROR.MODEL_NOT_FOUND, "workers-ai: model unavailable");
    if (/timeout/.test(msg)) throw new AiError(AI_ERROR.TIMEOUT, "workers-ai: request timed out");
    throw new AiError(AI_ERROR.OVERLOADED, "workers-ai: " + ((e && e.message) || "call failed"));
  }
  // Workers AI may hand back an already-parsed object when JSON mode is on.
  if (result && typeof result.response === "object" && result.response !== null) return prompts.validate ? prompts.validate(result.response) : result.response;
  const text = typeof result === "string" ? result : result && result.response;
  if (!text) throw new AiError(AI_ERROR.MALFORMED_RESPONSE, "workers-ai: empty response");
  return extractJson(text, prompts.validate);
}

// Which providers/models/keys exist right now. `settings` = { geminiModel, groqModel, openRouterModel, allowed:Set }.
export function buildAiCandidates(env, settings, opts) {
  const s = settings || {};
  const registry = [
    { id: "gemini", priority: 1, model: s.geminiModel || DEFAULT_GEMINI_MODEL, caps: { vision: true, maxContextTokens: 1_000_000 }, keys: [env.GEMINI_API_KEY, env.GEMINI_API_KEY_2], call: (m, p, k, sig) => callGemini(m, p, k, sig) },
    { id: "groq", priority: 2, model: s.groqModel || DEFAULT_GROQ_MODEL, caps: { vision: false, maxContextTokens: 128_000 }, keys: [env.GROQ_API_KEY, env.GROQ_API_KEY_2], call: (m, p, k, sig) => callGroq(m, p, k, sig) },
    { id: "openrouter", priority: 3, model: isFreeOpenRouterModel(s.openRouterModel) ? s.openRouterModel : DEFAULT_OPENROUTER_MODEL, caps: { vision: false, maxContextTokens: 32_000 }, keys: [env.OPENROUTER_API_KEY, env.OPENROUTER_API_KEY_2], call: (m, p, k, sig) => callOpenRouter(m, p, k, sig) },
    { id: "workers-ai", priority: 4, model: WORKERS_AI_MODEL, caps: { vision: false, maxContextTokens: 24_000 }, keys: [env.AI ? true : null], call: (m, p) => callWorkersAI(env, p) },
  ];
  const out = [];
  for (const prov of registry) {
    if (s.allowed && !s.allowed.has(prov.id)) continue;
    if (opts && opts.visionOnly && !prov.caps.vision) continue;
    prov.keys.forEach((apiKey, i) => {
      if (!apiKey) return;
      const keyId = prov.id === "workers-ai" ? "binding" : "key" + (i + 1);
      out.push({ providerId: prov.id, priority: prov.priority, modelId: prov.model, capabilities: prov.caps, keyId, healthKey: aiHealthKey(prov.id, prov.model, keyId), call: (prompts, signal) => prov.call(prov.model, prompts, apiKey === true ? undefined : apiKey, signal) });
    });
  }
  out.sort((a, b) => a.priority - b.priority);
  return out;
}
function orderCandidatesForPass(candidates, preferLargeContext) {
  const healthy = candidates.filter((c) => !isAiCoolingDown(c.healthKey));
  const cooling = candidates.filter((c) => isAiCoolingDown(c.healthKey));
  let ordered = healthy.length ? healthy.concat(cooling) : candidates;
  if (preferLargeContext) ordered = [...ordered].sort((a, b) => b.capabilities.maxContextTokens - a.capabilities.maxContextTokens);
  return ordered;
}

async function runProviderAttempt(candidate, prompts, limits) {
  let lastErr;
  for (let inPlace = 0; inPlace <= 1; inPlace++) {
    if (limits.budget) limits.budget.used++;
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limits.requestTimeoutMs);
    try {
      const raw = await candidate.call(prompts, controller.signal);
      recordAiSuccess(candidate.healthKey, Date.now() - started);
      noteAiStat("a." + candidate.providerId + ".ok");
      logAiAttempt({ provider: candidate.providerId, model: candidate.modelId, key: candidate.keyId, inPlace, latencyMs: Date.now() - started, status: "success" });
      return raw;
    } catch (rawErr) {
      const aiErr = classifyThrownError(candidate.providerId, rawErr);
      lastErr = aiErr;
      recordAiFailure(candidate.healthKey, aiErr);
      noteAiStat("a." + candidate.providerId + ".fail");
      noteAiStat("f." + candidate.providerId + "." + aiErr.category);
      logAiAttempt({ provider: candidate.providerId, model: candidate.modelId, key: candidate.keyId, inPlace, latencyMs: Date.now() - started, status: "failure", category: aiErr.category, statusCode: aiErr.statusCode });
      if (inPlace === 0 && AI_RETRY_IN_PLACE.has(aiErr.category)) {
        await sleep(Math.min(aiErr.retryAfterMs || backoffWithJitter(inPlace, AI_INPLACE_BACKOFF_BASE_MS), 5_000));
        continue;
      }
      throw aiErr;
    } finally { clearTimeout(timer); }
  }
  throw lastErr;
}

/**
 * Runs one stage through the provider chain.
 *   plan = {
 *     prompts,                      // { system, user, images?, validate?, temperature? }
 *     normalize(raw, providerId),   // throws to reject a reply and move to the next provider
 *     finalize?(result, attempt),   // optional: e.g. ask the SAME provider once more when the model essay is too short
 *     settings, visionOnly?, requestTimeoutMs?, totalMs?, passes?, budget?
 *   }
 * Resolves { result, provider, model }. Rejects with an AiError (category = the last failure) when nothing worked -
 * the caller decides whether to retry later. Never returns a made-up result.
 */
export async function runChain(env, plan) {
  const limits = { requestTimeoutMs: plan.requestTimeoutMs || 60_000, budget: plan.budget };
  const totalMs = plan.totalMs || 100_000;
  const passes = plan.passes || 2;
  const candidates = buildAiCandidates(env, plan.settings, { visionOnly: plan.visionOnly });
  if (!candidates.length) throw new AiError(AI_ERROR.AUTH, plan.visionOnly ? "no vision-capable AI provider is configured" : "no AI provider is configured");
  const startedAt = Date.now();
  const timeIsUp = () => Date.now() - startedAt > totalMs || (plan.budget && plan.budget.used >= plan.budget.max);
  let lastErr = null;
  let preferLargeContext = false;
  for (let pass = 1; pass <= passes; pass++) {
    if (timeIsUp()) break;
    const ordered = orderCandidatesForPass(candidates, preferLargeContext);
    for (let i = 0; i < ordered.length; i++) {
      if (timeIsUp()) break;
      const c = ordered[i];
      try {
        const raw = await runProviderAttempt(c, plan.prompts, limits);
        const result = plan.normalize(raw, c.providerId);
        const attempt = { provider: c.providerId, run: (p) => runProviderAttempt(c, p, limits) };
        const final = plan.finalize ? await plan.finalize(result, attempt) : result;
        return { result: final, provider: c.providerId, model: c.modelId };
      } catch (err) {
        lastErr = err instanceof AiError ? err : new AiError(AI_ERROR.MALFORMED_RESPONSE, "reply rejected: " + ((err && err.message) || "invalid"));
        if (lastErr.category === AI_ERROR.CONTEXT_TOO_LONG) preferLargeContext = true;
        if (i < ordered.length - 1) await sleep(AI_ATTEMPT_PAUSE_MS);
      }
    }
    if (pass < passes && !timeIsUp()) await sleep(AI_PASS_RETRY_PAUSE_MS);
  }
  throw lastErr || new AiError(AI_ERROR.TIMEOUT, "ran out of time before any provider answered");
}
