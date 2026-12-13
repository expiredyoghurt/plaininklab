// Plain Ink Lab - PSLE Composition Coach v1.4.1 - gamification + analytics. PURE functions: no database, no AI, no network.
// Everything here is DERIVED from compositions that are already marked (plus the pupil's accepted habits), so:
//   - past compositions count from day one, and
//   - marks are never the currency: XP rewards finishing, redrafting, fixing flagged errors and trying a habit.
// A "sub" is { id, parent_id, topic_id, topic, completed_at (ms), text, wordCount, grade (the stored grade JSON) }, sorted oldest first.

export const SGT_MS = 8 * 3600 * 1000;
const DAY = 86400000;
export const AREA_KEYS = ["topic_relevance", "interest_development", "accuracy_of_language", "vocabulary_sentence_structures", "organisation"];
export const AREA_LABELS = { topic_relevance: "Topic & relevance", interest_development: "Interest & development", accuracy_of_language: "Accuracy of language", vocabulary_sentence_structures: "Vocabulary & sentences", organisation: "Organisation" };
export const LENS_KEYS = ["language_restraint", "plot_control", "realism", "finesse"];
export const LENS_LABELS = { language_restraint: "Language restraint", plot_control: "Plot control", realism: "Realism", finesse: "Finesse" };
export const RATING_N = { "Needs Work": 1, Developing: 2, Strong: 3 };

// ---- XP rules (kept in one place so the guide and the tests agree) ----
export const XP = { compose: 20, redraft: 30, perFixed: 5, maxFixed: 8, habit: 25, perDayRewarded: 2 };
export const LEVEL_NAMES = ["Doodler", "Sketcher", "Storyteller", "Wordsmith", "Plot Planner", "Scene Setter", "Author", "Master Author"];
export const xpForLevel = (n) => 25 * n * (n - 1); // level 1 = 0, 2 = 50, 3 = 150, 4 = 300 ...
export function levelOf(xp) {
  let n = 1;
  while (xp >= xpForLevel(n + 1)) n++;
  const lo = xpForLevel(n), hi = xpForLevel(n + 1);
  return { level: n, name: LEVEL_NAMES[Math.min(n, LEVEL_NAMES.length) - 1], xp, into: xp - lo, span: hi - lo, next: hi };
}

// ---- text helpers ----
const normText = (s) => String(s || "").toLowerCase().replace(/[‘’‛′]/g, "'").replace(/[“”‟″]/g, '"').replace(/\s+/g, " ").trim();
const tokens = (s) => normText(s).split(/[^a-z0-9']+/).filter(Boolean);
// 0 = identical wording, 1 = nothing in common (word counts compared as multisets)
export function changeRatio(a, b) {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length && !tb.length) return 0;
  const bag = new Map();
  for (const w of ta) bag.set(w, (bag.get(w) || 0) + 1);
  let common = 0;
  for (const w of tb) { const c = bag.get(w) || 0; if (c > 0) { common++; bag.set(w, c - 1); } }
  return 1 - common / Math.max(ta.length, tb.length);
}
export const MIN_CHANGE = 0.05; // a redraft must change at least 5% of the words to count

// How many of the parent's flagged errors (the quoted "log" items) are gone from the redraft?
export function fixedCount(parent, redraft) {
  if (!parent || !parent.grade || !redraft || changeRatio(parent.text, redraft.text) < MIN_CHANGE) return 0;
  const was = normText(parent.text), now = normText(redraft.text);
  let n = 0;
  for (const it of parent.grade.log || []) {
    const q = normText(it.quote);
    if (q && was.includes(q) && !now.includes(q)) n++;
  }
  return Math.min(n, XP.maxFixed);
}

// ---- dates (Singapore time) ----
export const dayKey = (ms) => Math.floor((ms + SGT_MS) / DAY);
export const weekIndex = (ms) => Math.floor((dayKey(ms) + 3) / 7); // Monday-based weeks; 1970-01-01 was a Thursday
export const weekStartMs = (w) => (w * 7 - 3) * DAY - SGT_MS;

// ---- XP per composition ----
// Returns the XP each completed composition earned, applying the daily cap of 2 rewarded pieces.
export function xpPerSub(subs, habitMetBySub) {
  const byId = new Map(subs.map((s) => [s.id, s]));
  const perDay = new Map(), out = new Map();
  for (const s of subs) {
    const d = dayKey(s.completed_at), used = perDay.get(d) || 0;
    const parent = s.parent_id ? byId.get(s.parent_id) : null;
    const isRedraft = !!parent && changeRatio(parent.text, s.text) >= MIN_CHANGE;
    const fixed = isRedraft ? fixedCount(parent, s) : 0;
    let base = 0;
    if (used < XP.perDayRewarded) { base = isRedraft ? XP.redraft + fixed * XP.perFixed : XP.compose; perDay.set(d, used + 1); }
    const habit = habitMetBySub && habitMetBySub.has(s.id) ? XP.habit : 0;
    out.set(s.id, { xp: base + habit, base, fixed, redraft: isRedraft, habit: habit > 0, capped: used >= XP.perDayRewarded });
  }
  return out;
}

// ---- weekly streak with one "freeze" (a single missed week is forgiven, at most once every 10 weeks) ----
export function streakAt(weeks, nowWeek) {
  let c = weeks.has(nowWeek) ? nowWeek : nowWeek - 1;
  let count = 0, lastBridge = null;
  for (let guard = 0; guard < 600; guard++) {
    if (weeks.has(c)) { count++; c--; continue; }
    if (weeks.has(c - 1) && (lastBridge === null || lastBridge - c >= 10)) { lastBridge = c; c--; continue; }
    break;
  }
  return { count, usedFreeze: lastBridge !== null, activeThisWeek: weeks.has(nowWeek), atRisk: count > 0 && !weeks.has(nowWeek) };
}
export function bestStreak(weeks) {
  let best = 0;
  for (const w of weeks) best = Math.max(best, streakAt(weeks, w).count);
  return best;
}

// ---- skill map: 5 rubric areas + 4 Maturity lenses, each Bronze / Silver / Gold ----
// v1.7: the map is the AVERAGE of the pupil's most recently written compositions: all of them while they have 1 to 3,
// then only the latest 3. So it exists after one composition, and moves smoothly as new ones come in.
//   Gold needs at least 3 compositions: with 1 or 2, the map is capped at Silver.
//   Areas (Band 1-5):   Bronze = average Band 3+,      Silver = 4+,        Gold = 4.5+
//   Lenses (rating 1-3): Bronze = average Developing 2+, Silver = 2.5+,      Gold = 2.67+ (e.g. Strong, Strong, Developing)
export const LEVEL_LABELS = ["Not yet", "Bronze", "Silver", "Gold"];
export const MAP_WINDOW = 3;
const AREA_STEPS = [[1, 0], [3, 1], [4, 2], [4.5, 3]]; // [average, position on the 0-3 map]
const LENS_STEPS = [[1, 0], [2, 1], [2.5, 2], [2.66, 3]];
function stepPos(steps, avg) {
  if (avg <= steps[0][0]) return 0;
  for (let i = 1; i < steps.length; i++) {
    if (avg <= steps[i][0]) { const [a0, p0] = steps[i - 1], [a1, p1] = steps[i]; return p0 + ((avg - a0) / (a1 - a0)) * (p1 - p0); }
  }
  return 3;
}
function skillValue(g, key) {
  if (!g) return null;
  if (AREA_KEYS.includes(key)) return g.areas && g.areas[key] ? { n: g.areas[key].band } : null;
  const l = g.maturity && g.maturity.lenses && g.maturity.lenses[key];
  return l && RATING_N[l.rating] ? { n: RATING_N[l.rating] } : null;
}
export function skillLevel(subs, key) {
  const vals = subs.map((s) => skillValue(s.grade, key)).filter((x) => x && x.n > 0);
  if (!vals.length) return { level: 0, fill: 0, avg: null, latest: null, count: 0 };
  const win = vals.slice(-MAP_WINDOW); // subs are in the order they were written
  const avg = win.reduce((t, x) => t + x.n, 0) / win.length;
  let fill = stepPos(AREA_KEYS.includes(key) ? AREA_STEPS : LENS_STEPS, avg);
  if (win.length < MAP_WINDOW) fill = Math.min(fill, 2.99); // v1.6.2: no Gold until there are 3 compositions (Silver is the cap)
  return { level: Math.min(3, Math.floor(fill + 1e-9)), fill: Math.round(fill * 100) / 100, avg: Math.round(avg * 100) / 100, latest: vals[vals.length - 1].n, count: win.length };
}
export function masteryMap(subs) {
  const latest = subs.length ? subs[subs.length - 1].grade : null;
  return [...AREA_KEYS, ...LENS_KEYS].map((key) => {
    const sl = skillLevel(subs, key), isArea = AREA_KEYS.includes(key);
    const nextStep = latest ? (isArea ? (latest.areas[key] || {}).how_to_level_up : latest.maturity && latest.maturity.lenses[key] ? latest.maturity.lenses[key].comment : "") : "";
    const target = sl.level === 0 ? (isArea ? "Average Band 3 over your last 3" : "Average Developing over your last 3") : sl.level === 1 ? (isArea ? "Average Band 4 over your last 3" : "Average halfway between Developing and Strong over your last 3") : sl.level === 2 ? (isArea ? "Average Band 4.5 over your last 3" : "Strong in nearly all of your last 3") : "Mastered: keep your next 3 this strong";
    return { key, label: (isArea ? AREA_LABELS : LENS_LABELS)[key], kind: isArea ? "area" : "lens", level: sl.level, fill: sl.fill, avg: sl.avg, levelName: LEVEL_LABELS[sl.level], latest: sl.latest, target, nextStep: nextStep || "" };
  });
}

// ---- badges ----
export const BADGES = [
  { id: "first_draft", name: "First Draft", desc: "Finish your first marked composition." },
  { id: "redrafter", name: "Redrafter", desc: "Redraft a composition after reading the feedback." },
  { id: "error_hunter", name: "Error Hunter", desc: "Fix 5 flagged errors in your redrafts." },
  { id: "habit_keeper", name: "Habit Keeper", desc: "Try a 'Try next time' habit and show it in your next piece." },
  { id: "plain_precise", name: "Plain and Precise", desc: "Reach Silver in Language restraint." },
  { id: "one_problem", name: "One Problem, One Turning Point", desc: "Reach Silver in Plot control." },
  { id: "sounds_real", name: "Sounds Real", desc: "Reach Silver in Realism." },
  { id: "trust_reader", name: "Trust the Reader", desc: "Reach Silver in Finesse." },
  { id: "theme_on_show", name: "Theme on Show", desc: "A strong theme in 2 of your last 3 compositions." },
  { id: "picture_matters", name: "Picture That Matters", desc: "Picture used as a turning point in 2 of your last 3 compositions." },
  { id: "streak_4", name: "Four-Week Streak", desc: "Write something in 4 weeks in a row." },
  { id: "on_the_rise", name: "On the Rise", desc: "Beat your own best score (from your second composition on)." },
];
export function earnedBadges(subs, ctx) {
  const e = new Set();
  const last3 = subs.slice(-3);
  if (subs.length) e.add("first_draft");
  if (ctx.redrafts >= 1) e.add("redrafter");
  if (ctx.fixedTotal >= 5) e.add("error_hunter");
  if (ctx.habitsMet >= 1) e.add("habit_keeper");
  const lv = (k) => skillLevel(subs, k).level;
  if (lv("language_restraint") >= 2) e.add("plain_precise");
  if (lv("plot_control") >= 2) e.add("one_problem");
  if (lv("realism") >= 2) e.add("sounds_real");
  if (lv("finesse") >= 2) e.add("trust_reader");
  if (last3.length >= 2 && last3.filter((s) => s.grade && s.grade.litmus && s.grade.litmus.verdict === "Strong").length >= 2) e.add("theme_on_show");
  if (last3.length >= 2 && last3.filter((s) => s.grade && s.grade.picture_integration && s.grade.picture_integration.verdict === "Integral").length >= 2) e.add("picture_matters");
  if (ctx.bestStreak >= 4) e.add("streak_4");
  if (subs.length >= 2) {
    const tot = (s) => (s.total != null ? s.total : null);
    const prev = Math.max(...subs.slice(0, -1).map(tot).filter((x) => x != null), -1), cur = tot(subs[subs.length - 1]);
    if (cur != null && prev >= 0 && cur > prev) e.add("on_the_rise");
  }
  return e;
}

// ---- everything one pupil sees ----
// habits: [{ id, lens, text, base, created_at, met_submission, met_at }]  (met_submission set once it has been met)
export function progressFor(subs, habits, prefs, nowMs) {
  const metBySub = new Map();
  for (const h of habits || []) if (h.met_submission) metBySub.set(h.met_submission, true);
  const per = xpPerSub(subs, metBySub);
  const total = [...per.values()].reduce((a, x) => a + x.xp, 0);
  const weeks = new Set(subs.map((s) => weekIndex(s.completed_at)));
  const nowWeek = weekIndex(nowMs);
  const streak = streakAt(weeks, nowWeek);
  const best = bestStreak(weeks);
  const ctx = { redrafts: [...per.values()].filter((x) => x.redraft).length, fixedTotal: [...per.values()].reduce((a, x) => a + x.fixed, 0), habitsMet: metBySub.size, bestStreak: best };
  const earned = earnedBadges(subs, ctx);
  const before = subs.length > 1 ? subs.slice(0, -1) : [];
  // the "new" badges are those the latest composition unlocked
  let beforeEarned = new Set();
  if (subs.length) {
    const subsBefore = before, perB = xpPerSub(subsBefore, metBySub);
    const wB = new Set(subsBefore.map((s) => weekIndex(s.completed_at)));
    const habitsBefore = [...metBySub.keys()].filter((id) => subsBefore.some((s) => s.id === id)).length;
    beforeEarned = earnedBadges(subsBefore, { redrafts: [...perB.values()].filter((x) => x.redraft).length, fixedTotal: [...perB.values()].reduce((a, x) => a + x.fixed, 0), habitsMet: habitsBefore, bestStreak: bestStreak(wB) });
  }
  const last = subs[subs.length - 1] || null;
  const lastGain = last ? { submissionId: last.id, ...per.get(last.id), newBadges: BADGES.filter((b) => earned.has(b.id) && !beforeEarned.has(b.id)).map((b) => b.id) } : null;
  const growth = subs.slice(-8).map((s) => ({ id: s.id, at: s.completed_at, total: s.total, contentScore: s.grade && s.grade.content ? s.grade.content.score : null, languageScore: s.grade && s.grade.language ? s.grade.language.score : null, content: s.grade ? s.grade.content : null, areas: Object.fromEntries(AREA_KEYS.map((k) => [k, s.grade && s.grade.areas[k] ? s.grade.areas[k].band : null])) }));
  const trend = [];
  if (subs.length >= 2) {
    const a = subs[subs.length - 2].grade, b = subs[subs.length - 1].grade;
    for (const k of AREA_KEYS) { const d = b.areas[k].band - a.areas[k].band; if (d !== 0) trend.push({ key: k, label: AREA_LABELS[k], delta: d }); }
    for (const k of LENS_KEYS) { const x = skillValue(a, k), y = skillValue(b, k); if (x && y && x.n !== y.n) trend.push({ key: k, label: LENS_LABELS[k], delta: y.n - x.n }); }
  }
  return {
    xp: levelOf(total), streak: { ...streak, best, hidden: !!(prefs && prefs.hideStreak) },
    mastery: masteryMap(subs), badges: BADGES.map((b) => ({ ...b, earned: earned.has(b.id) })), growth, trend,
    lastGain, counts: { compositions: subs.length, redrafts: ctx.redrafts, fixed: ctx.fixedTotal, habitsMet: ctx.habitsMet },
  };
}

// ---- habit challenge ----
// A habit is for one Maturity lens. It is met by the first composition AFTER it was accepted whose rating for that lens
// is Strong, or is higher than the rating on the piece it was accepted from.
export function habitMet(habit, subs) {
  for (const s of subs) {
    if (s.completed_at <= habit.created_at || s.id === habit.from_submission) continue;
    const l = s.grade && s.grade.maturity && s.grade.maturity.lenses[habit.lens];
    if (!l) continue;
    const n = RATING_N[l.rating] || 0;
    if (n === 3 || n > habit.base) return s;
  }
  return null;
}

// ---- teacher analytics (many pupils) ----
// pupils: [{ id, name, email, subs: [...], habits: [...], hideStreak }]; events: [{ user_id, type, step, created_at }]
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

export function analyticsFor(pupils, events, nowMs, opts) {
  const quietDays = (opts && opts.quietDays) || 21;
  const rows = [], errTags = new Map(), lensCount = Object.fromEntries(LENS_KEYS.map((k) => [k, { strong: 0, developing: 0, needsWork: 0 }]));
  const areaBands = Object.fromEntries(AREA_KEYS.map((k) => [k, []]));
  const topics = new Map(), weeklyMap = new Map(), pic = { Integral: 0, Incidental: 0, Missing: 0 };
  const redraftPairs = [], hoursToRedraft = [], badgeUnlocks = Object.fromEntries(BADGES.map((b) => [b.id, 0]));
  let litmusN = 0, litmusTrap = 0, compositionsAll = 0, rootsAll = 0, rootsRedrafted = 0;
  const firstBadgeAt = new Map();

  for (const p of pupils) {
    const subs = p.subs, p2 = progressFor(subs, p.habits, { hideStreak: p.hideStreak }, nowMs);
    const byId = new Map(subs.map((s) => [s.id, s]));
    const redraftedParents = new Set();
    const tags = new Map();
    for (const s of subs) {
      compositionsAll++;
      const w = weekIndex(s.completed_at), isRedraft = !!(s.parent_id && byId.has(s.parent_id) && changeRatio(byId.get(s.parent_id).text, s.text) >= MIN_CHANGE);
      const wk = weeklyMap.get(w) || { week: w, compositions: 0, redrafts: 0, pupils: new Set() };
      if (isRedraft) wk.redrafts++; else wk.compositions++;
      wk.pupils.add(p.id); weeklyMap.set(w, wk);
      if (isRedraft) {
        const par = byId.get(s.parent_id); redraftedParents.add(par.id);
        hoursToRedraft.push((s.completed_at - par.completed_at) / 3600000);
        redraftPairs.push({ dTotal: (s.total ?? 0) - (par.total ?? 0), fixed: fixedCount(par, s) });
      } else rootsAll++;
      const g = s.grade; if (!g) continue;
      for (const it of g.log || []) { tags.set(it.tag, (tags.get(it.tag) || 0) + 1); const e = errTags.get(it.tag) || { tag: it.tag, count: 0, pupils: new Set() }; e.count++; e.pupils.add(p.id); errTags.set(it.tag, e); }
      for (const k of AREA_KEYS) if (g.areas[k]) areaBands[k].push(g.areas[k].band);
      if (g.maturity) for (const k of LENS_KEYS) { const l = g.maturity.lenses[k]; if (l) { const c = lensCount[k]; if (l.rating === "Strong") c.strong++; else if (l.rating === "Developing") c.developing++; else c.needsWork++; } }
      litmusN++; if (g.litmus && (g.litmus.verdict !== "Strong" || g.litmus.relevance_trap)) litmusTrap++;
      if (g.picture_integration && pic[g.picture_integration.verdict] != null) pic[g.picture_integration.verdict]++;
      const key = s.topic || "(own topic)", t = topics.get(key) || { topic: key, n: 0, totals: [], traps: 0 };
      t.n++; if (s.total != null) t.totals.push(s.total); if (g.litmus && (g.litmus.verdict !== "Strong" || g.litmus.relevance_trap)) t.traps++; topics.set(key, t);
    }
    rootsRedrafted += redraftedParents.size;
    const first = subs[0], last = subs[subs.length - 1];
    const earnedIds = p2.badges.filter((b) => b.earned).map((b) => b.id);
    for (const id of earnedIds) badgeUnlocks[id]++;
    const lastAt = last ? last.completed_at : null;
    const quiet = !last || nowMs - lastAt > quietDays * DAY;
    const stalled = subs.length >= 3 && (() => { const t = subs.slice(-3).map((s) => s.total).filter((x) => x != null); return t.length === 3 && t[2] <= t[0]; })();
    const areaDelta = {};
    if (subs.length >= 2) for (const k of AREA_KEYS) areaDelta[k] = last.grade.areas[k].band - first.grade.areas[k].band;
    const lensNow = {}; for (const m of p2.mastery) if (m.kind === "lens") lensNow[m.key] = m.levelName;
    rows.push({
      id: p.id, name: p.name, email: p.email, compositions: subs.length, redrafts: p2.counts.redrafts, firstTotal: first ? first.total : null, lastTotal: last ? last.total : null,
      change: first && last && subs.length >= 2 ? last.total - first.total : null, areaDelta, lensNow, skills: p2.mastery.map((m) => m.level), lastAt, quiet, stalled,
      xp: p2.xp.xp, level: p2.xp.level, levelName: p2.xp.name, streak: p2.streak.count, bestStreak: p2.streak.best, badges: earnedIds, habitsMet: p2.counts.habitsMet,
      topErrors: [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([tag, n]) => ({ tag, n })),
      recent: subs.slice(-6).map((s) => ({ id: s.id, total: s.total, at: s.completed_at })),
    });
    // reward check: writing actions in the 4 weeks before vs after the pupil's first badge (needs a badge date: use the composition that unlocked it)
    let firstAt = null;
    for (let i = 1; i <= subs.length; i++) { const pp = progressFor(subs.slice(0, i), p.habits, {}, subs[i - 1].completed_at); if (pp.badges.some((b) => b.earned && b.id !== "first_draft")) { firstAt = subs[i - 1].completed_at; break; } }
    if (firstAt != null) firstBadgeAt.set(p.id, firstAt);
  }
  // reward check
  const before = [], after = [];
  for (const p of pupils) {
    const at = firstBadgeAt.get(p.id); if (at == null) continue;
    const W = 28 * DAY;
    if (nowMs - at < W) continue; // needs 4 weeks of "after"
    before.push(p.subs.filter((s) => s.completed_at < at && s.completed_at >= at - W).length / 4);
    after.push(p.subs.filter((s) => s.completed_at > at && s.completed_at <= at + W).length / 4);
  }
  // events -> funnel + engagement
  const funnel = {}, started = new Set();
  for (const e of events || []) if (e.type === "wizard_step") { funnel[e.step] = funnel[e.step] || new Set(); funnel[e.step].add(e.user_id + ":" + (e.ref || "")); }
  const funnelOut = [1, 2, 3, 4].map((st) => ({ step: st, name: ["Topic", "Pictures", "Writing", "Send"][st - 1], count: funnel[st] ? funnel[st].size : 0 }));
  const weekly = [...weeklyMap.values()].sort((a, b) => a.week - b.week).slice(-12).map((w) => ({ weekStart: weekStartMs(w.week), compositions: w.compositions, redrafts: w.redrafts, pupils: w.pupils.size }));
  const withHabit = pupils.filter((p) => (p.habits || []).length).length;
  return {
    generatedAt: nowMs, pupils: rows.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0)),
    totals: { pupils: pupils.length, active: rows.filter((r) => !r.quiet).length, compositions: compositionsAll, redrafts: redraftPairs.length },
    growth: { stalled: rows.filter((r) => r.stalled).map((r) => r.id), quiet: rows.filter((r) => r.quiet && r.compositions > 0).map((r) => r.id), redraftImpact: { pairs: redraftPairs.length, avgTotalChange: r1(avg(redraftPairs.map((x) => x.dTotal))), avgFixed: r1(avg(redraftPairs.map((x) => x.fixed))) } },
    weak: {
      errorTags: [...errTags.values()].sort((a, b) => b.count - a.count).slice(0, 10).map((e) => ({ tag: e.tag, count: e.count, pupils: e.pupils.size })),
      lenses: LENS_KEYS.map((k) => ({ key: k, label: LENS_LABELS[k], ...lensCount[k] })),
      areas: AREA_KEYS.map((k) => ({ key: k, label: AREA_LABELS[k], avgBand: r1(avg(areaBands[k])), n: areaBands[k].length })),
      themeTrapRate: litmusN ? r1((litmusTrap / litmusN) * 100) : null, pictureUse: pic,
      byTopic: [...topics.values()].map((t) => ({ topic: t.topic, n: t.n, avgTotal: r1(avg(t.totals)), trapRate: t.n ? r1((t.traps / t.n) * 100) : null })).sort((a, b) => b.n - a.n).slice(0, 15),
    },
    engagement: {
      weekly, redraftRate: rootsAll ? r1((rootsRedrafted / rootsAll) * 100) : null, medianHoursToRedraft: r1(median(hoursToRedraft)),
      streaks: { active: rows.filter((r) => r.streak >= 2).length, best: rows.reduce((m, r) => Math.max(m, r.bestStreak), 0) },
      funnel: funnelOut, badgeUnlocks: BADGES.map((b) => ({ id: b.id, name: b.name, pupils: badgeUnlocks[b.id] })), habitUptake: { pupils: withHabit, of: pupils.length },
      rewardCheck: { pupils: before.length, beforePerWeek: r1(avg(before)), afterPerWeek: r1(avg(after)), note: "Correlation only: it cannot show that a badge caused the change." },
    },
  };
}
