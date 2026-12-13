// Pure maths of v1.1 gamification + analytics (src/game.js). No database, no AI.
import { check, summary } from "./_sqlite.mjs";
import { levelOf, xpForLevel, changeRatio, fixedCount, xpPerSub, weekIndex, streakAt, bestStreak, skillLevel, masteryMap, habitMet, progressFor, analyticsFor, XP, AREA_KEYS, LENS_KEYS, MIN_CHANGE } from "../src/game.js";

const DAY = 86400000, SGT = 8 * 3600000;
const MON = Date.UTC(2026, 10, 2, 0, 0) - SGT; // Monday 2 Nov 2026 00:00 Singapore time
const at = (week, day = 0, hour = 12) => MON + week * 7 * DAY + day * DAY + hour * 3600000;
const grade = (o = {}) => ({
  litmus: { verdict: o.litmus || "Strong", relevance_trap: !!o.trap },
  picture_integration: { verdict: o.pic || "Integral" },
  areas: Object.fromEntries(AREA_KEYS.map((k) => [k, { band: (o.bands && o.bands[k]) || o.band || 3, how_to_level_up: "Do X for " + k }])),
  maturity: o.noMaturity ? null : { try_next: "Try one plain image.", lenses: Object.fromEntries(LENS_KEYS.map((k) => [k, { rating: (o.lenses && o.lenses[k]) || o.lens || "Developing", comment: "c " + k }])) },
  log: o.log || [], content: { score: 12, band: 3 }, language: { score: 11, band: 3 },
});
let n = 0;
const sub = (week, o = {}) => ({ id: o.id || "s" + ++n, parent_id: o.parent || null, topic: o.topic || "Courage", completed_at: o.at != null ? o.at : at(week), text: o.text || "I walked to school and felt afraid of the dark lane near my house today.", total: o.total != null ? o.total : 24, grade: grade(o) });

// levels
check("level 1 at 0 XP", levelOf(0).level === 1 && levelOf(0).name === "Doodler");
check("level thresholds 50/150/300", xpForLevel(2) === 50 && xpForLevel(3) === 150 && xpForLevel(4) === 300);
check("level 2 at 50 XP, still 1 at 49", levelOf(50).level === 2 && levelOf(49).level === 1);
check("level progress bar numbers", levelOf(80).into === 30 && levelOf(80).span === 100 && levelOf(80).next === 150);

// change + fix-it
check("identical text changes nothing", changeRatio("a b c d", "a b c d") === 0);
check("different text counts as a change", changeRatio("the dog ran home fast", "the dog walked home slowly") >= MIN_CHANGE);
const bad = "She go to school", good = "She went to school";
const p1 = sub(0, { id: "p1", text: "Yesterday. " + bad + " and then she sat down quietly in class.", log: [{ tag: "tense", quote: bad }, { tag: "grammar", quote: "never in text" }] });
const r1 = sub(0, { id: "r1", parent: "p1", at: at(0, 1), text: "Yesterday. " + good + " and then she sat down quietly in class." });
check("fixed count: only quotes that were in the original and are now gone", fixedCount(p1, r1) === 1);
const lazy = sub(0, { id: "r2", parent: "p1", text: p1.text });
check("a redraft with no real change fixes nothing", fixedCount(p1, lazy) === 0);

// XP
let per = xpPerSub([p1, r1], new Map());
check("composition = 20 XP", per.get("p1").xp === XP.compose);
check("redraft = 30 + 5 per fixed error", per.get("r1").xp === XP.redraft + XP.perFixed && per.get("r1").redraft && per.get("r1").fixed === 1);
const d1 = sub(0, { id: "d1", at: at(1, 0, 9) }), d2 = sub(0, { id: "d2", at: at(1, 0, 10) }), d3 = sub(0, { id: "d3", at: at(1, 0, 11) });
per = xpPerSub([d1, d2, d3], new Map());
check("daily cap: only 2 rewarded pieces per day", per.get("d1").xp === 20 && per.get("d2").xp === 20 && per.get("d3").xp === 0 && per.get("d3").capped);
per = xpPerSub([p1], new Map([["p1", true]]));
check("habit met adds 25 XP", per.get("p1").xp === XP.compose + XP.habit);
const long = sub(0, { id: "L", total: 36, text: Array(900).fill("word").join(" ") });
check("length and marks never change XP", xpPerSub([long], new Map()).get("L").xp === 20 && xpPerSub([sub(0, { id: "M", total: 5 })], new Map()).get("M").xp === 20);

// weeks and streak (Singapore Monday boundary)
check("Sunday 23:59 and Monday 00:00 (SGT) are different weeks", weekIndex(MON - 1) !== weekIndex(MON) && weekIndex(MON + 6 * DAY + 23 * 3600000) === weekIndex(MON));
const wk = (...ws) => new Set(ws.map((w) => weekIndex(at(w))));
const now = weekIndex(at(5));
check("3 weeks in a row", streakAt(wk(3, 4, 5), now).count === 3);
check("this week not yet written: streak stays alive", streakAt(wk(3, 4), now).count === 2 && streakAt(wk(3, 4), now).atRisk);
check("one missed week is forgiven (freeze)", streakAt(wk(1, 2, 4, 5), now).count === 4 && streakAt(wk(1, 2, 4, 5), now).usedFreeze);
check("two missed weeks break it", streakAt(wk(1, 2, 5), now).count === 1);
check("freeze only once in 10 weeks", streakAt(wk(0, 2, 4, 5), now).count === 3);
check("best streak over history", bestStreak(wk(0, 1, 2, 3, 6)) === 4);

// mastery
const strong = (k, w) => sub(w, { lenses: { [k]: "Strong" }, lens: "Developing" });
check("one composition is enough: Band 3 = Bronze", skillLevel([sub(0, { band: 3 })], "organisation").level === 1);
check("Band 2 on its own is not yet Bronze", skillLevel([sub(0, { band: 2 })], "organisation").level === 0);
check("one or two perfect compositions are capped at Silver", skillLevel([sub(0, { band: 5 })], "organisation").level === 2 && skillLevel([sub(0, { band: 5 }), sub(1, { band: 5 })], "organisation").level === 2 && skillLevel([sub(0, { band: 5 })], "organisation").fill < 3);
check("Gold opens up with the third strong composition", skillLevel([5, 5, 5].map((b, w) => sub(w, { band: b })), "organisation").level === 3);
check("two compositions: the map is their average (Band 5 + Band 3 = 4 = Silver)", skillLevel([sub(0, { band: 5 }), sub(1, { band: 3 })], "organisation").level === 2 && skillLevel([sub(0, { band: 5 }), sub(1, { band: 3 })], "organisation").avg === 4);
check("two compositions: a weak second pulls it down (Band 4 + Band 2 = 3 = Bronze)", skillLevel([sub(0, { band: 4 }), sub(1, { band: 2 })], "organisation").level === 1);
check("three compositions: average of all three (5, 4, 3 = 4)", skillLevel([sub(0, { band: 5 }), sub(1, { band: 4 }), sub(2, { band: 3 })], "organisation").avg === 4);
check("a fourth: only the 3 most recently written count (1, 4, 4, 5 -> avg of 4, 4, 5)", skillLevel([sub(0, { band: 1 }), sub(1, { band: 4 }), sub(2, { band: 4 }), sub(3, { band: 5 })], "organisation").avg === 4.33 && skillLevel([sub(0, { band: 1 }), sub(1, { band: 4 }), sub(2, { band: 4 }), sub(3, { band: 5 })], "organisation").count === 3);
check("old weak work drops out: five compositions, the last 3 decide", skillLevel([1, 1, 5, 5, 5].map((b, w) => sub(w, { band: b })), "organisation").level === 3);
check("the position on the map moves smoothly with the average", (() => { const f = (b) => skillLevel([sub(0, { band: b })], "organisation").fill; return f(2) < f(3) && f(3) < f(4) && f(4) < f(5) && f(3) === 1 && f(4) === 2 && f(5) > 2.9 && f(5) < 3; })());
const ls = (...r) => r.map((x, w) => sub(w, { lenses: { realism: x }, lens: "Developing" }));
check("lenses average too: Strong, Developing = 2.5 = Silver", skillLevel(ls("Strong", "Developing"), "realism").level === 2);
check("lenses: Developing alone is Bronze, Needs Work alone is not yet", skillLevel(ls("Developing"), "realism").level === 1 && skillLevel(ls("Needs Work"), "realism").level === 0);
check("lenses: Strong, Strong, Developing is Gold; the last 3 only", skillLevel(ls("Needs Work", "Strong", "Strong", "Developing"), "realism").level === 3 && skillLevel(ls("Strong", "Strong"), "realism").level === 2);
check("a composition with no maturity data is skipped for lenses", skillLevel([sub(0, { noMaturity: true })], "realism").level === 0 && skillLevel([sub(0, { noMaturity: true }), ...ls("Strong")], "realism").level === 2);
const mm = masteryMap([sub(0, { band: 3 })]);
check("mastery map has 9 skills with a next step", mm.length === 9 && mm.every((m) => m.target) && mm[0].nextStep.startsWith("Do X"));

// habits
const hb = { lens: "realism", base: 1, created_at: at(0, 2), from_submission: "h0" };
check("habit met when the next piece is Strong", !!habitMet(hb, [sub(1, { lenses: { realism: "Strong" } })]));
check("habit met when the rating rises", !!habitMet(hb, [sub(1, { lenses: { realism: "Developing" } })]));
check("habit not met by the same piece or by no improvement", !habitMet({ ...hb, base: 2 }, [sub(1, { lenses: { realism: "Developing" } })]) && !habitMet(hb, [sub(0, { id: "h0", lenses: { realism: "Strong" } })]));
check("habit ignores pieces finished before it was accepted", !habitMet(hb, [sub(0, { at: at(0, 1), lenses: { realism: "Strong" } })]));

// whole progress
const subs = [sub(0, { id: "a", total: 20 }), sub(1, { id: "b", total: 24 }), sub(2, { id: "c", total: 26 })];
const pr = progressFor(subs, [], {}, at(2, 3));
check("progress: XP, level, streak, 9 skills, 12 badges", pr.xp.xp === 60 && pr.xp.level === 2 && pr.streak.count === 3 && pr.mastery.length === 9 && pr.badges.length === 12);
check("growth carries the Content and Language scores for the chart", pr.growth.length === 3 && pr.growth.every((g) => Number.isInteger(g.contentScore) && Number.isInteger(g.languageScore)));
check("badges: first draft + on the rise, not redrafter", pr.badges.find((b) => b.id === "first_draft").earned && pr.badges.find((b) => b.id === "on_the_rise").earned && !pr.badges.find((b) => b.id === "redrafter").earned);
const dip = [sub(0, { id: "a", total: 20 }), sub(1, { id: "b", total: 18 }), sub(2, { id: "c", total: 22 })];
const ng = progressFor(dip, [], {}, at(2, 3)).lastGain.newBadges;
check("the latest piece's new badge is reported once (and old ones are not)", ng.includes("on_the_rise") && !ng.includes("first_draft") && !progressFor(subs, [], {}, at(2, 3)).lastGain.newBadges.includes("on_the_rise"));
check("first composition reports First Draft as new", progressFor([subs[0]], [], {}, at(0, 3)).lastGain.newBadges.includes("first_draft"));
check("trend vs previous piece", progressFor([sub(0, { band: 3 }), sub(1, { band: 4 })], [], {}, at(1, 2)).trend.some((t) => t.delta === 1));
check("hidden streak flag is passed through", progressFor(subs, [], { hideStreak: true }, at(2, 3)).streak.hidden === true);
check("empty pupil is fine", progressFor([], [], {}, at(2)).xp.xp === 0 && progressFor([], [], {}, at(2)).lastGain === null);

// analytics
const A = analyticsFor([
  { id: "u1", name: "Aisha", email: "a@x.sg", hideStreak: false, habits: [], subs: [sub(0, { id: "x1", total: 20, log: [{ tag: "tense", quote: "q" }] }), sub(1, { id: "x2", total: 20 }), sub(2, { id: "x3", total: 19, litmus: "Problematic", trap: true, pic: "Incidental", log: [{ tag: "tense", quote: "q" }] })] },
  { id: "u2", name: "Ben", email: "b@x.sg", hideStreak: false, habits: [], subs: [sub(0, { id: "y1", total: 20 })] },
  { id: "u3", name: "Cleo", email: "c@x.sg", hideStreak: false, habits: [], subs: [] },
], [{ user_id: "u1", type: "wizard_step", step: 1, ref: "r1" }, { user_id: "u1", type: "wizard_step", step: 2, ref: "r1" }, { user_id: "u2", type: "wizard_step", step: 1, ref: "r2" }], at(9));
const row = (id) => A.pupils.find((p) => p.id === id);
check("analytics: totals", A.totals.pupils === 3 && A.totals.compositions === 4);
check("analytics: a flat last three pieces is 'stalled'; long silence is 'quiet'", row("u1").stalled && A.growth.stalled.includes("u1") && row("u2").quiet && A.growth.quiet.includes("u2"));
check("analytics: pupils with nothing written are not flagged quiet in the list", !A.growth.quiet.includes("u3"));
check("analytics: error tags counted by piece and by pupil", A.weak.errorTags[0].tag === "tense" && A.weak.errorTags[0].count === 2 && A.weak.errorTags[0].pupils === 1);
check("analytics: theme trap rate and picture use", A.weak.themeTrapRate === 25 && A.weak.pictureUse.Incidental === 1 && A.weak.pictureUse.Integral === 3);
check("analytics: funnel counts distinct visits per step", A.engagement.funnel[0].count === 2 && A.engagement.funnel[1].count === 1 && A.engagement.funnel[3].count === 0);
check("analytics: lens table adds up", A.weak.lenses.every((l) => l.strong + l.developing + l.needsWork === 4));
check("analytics: each pupil row carries 9 skill levels for the mini skill map", row("u1").skills.length === 9 && row("u1").skills.every((x) => x >= 0 && x <= 3) && row("u3").skills.every((x) => x === 0));
check("analytics: per-pupil XP, level and badges visible to the teacher", row("u1").xp === 60 && row("u1").badges.includes("first_draft"));
const R = analyticsFor([{ id: "u1", name: "A", email: "a", habits: [], subs: [sub(0, { id: "p", text: "She go to school every day with her small red bag.", total: 20, log: [{ tag: "tense", quote: "She go" }] }), sub(0, { id: "q", parent: "p", at: at(0, 1), text: "She went to school every day with her small red bag.", total: 24 })] }], [], at(1));
check("analytics: redraft impact = change in total and errors fixed", R.growth.redraftImpact.pairs === 1 && R.growth.redraftImpact.avgTotalChange === 4 && R.growth.redraftImpact.avgFixed === 1 && R.engagement.redraftRate === 100);
check("analytics: the reward check says it is correlation only", /orrelation/.test(R.engagement.rewardCheck.note));

summary("game");
