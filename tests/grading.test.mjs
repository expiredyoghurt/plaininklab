import { check, summary } from "./_sqlite.mjs";
import { splitParagraphs, countWords, findQuoteInParagraph, locateQuote, normalizeGrade, applyGuardrails, normalizeOcr, normalizeModelEssay, finalizeModelEssay, GRADE_SYSTEM, MODEL_SYSTEM, buildGradeUser, buildModelUser, buildExternalPrompt, normalizeMaturity, BAND_RANGES } from "../src/grading.js";
import { GRADING_PROMPT } from "../src/prompts.js";
import { gradeReply, ESSAY, modelReply } from "./_fixtures.mjs";
import fs from "node:fs";

// --- the owner's prompt is embedded word for word, and nothing was dropped from it
const src = fs.readFileSync(new URL("../prompts/grading-prompt.md", import.meta.url), "utf8").replace(/\n$/, "");
check("grading prompt embedded verbatim", GRADING_PROMPT === src);
check("grade system prompt starts with the owner's prompt", GRADE_SYSTEM.startsWith(GRADING_PROMPT) && /Pipeline Instructions/.test(GRADE_SYSTEM));
check("model prompt starts with the owner's prompt", MODEL_SYSTEM.startsWith(GRADING_PROMPT));

// --- text helpers
check("countWords", countWords("  one two\nthree ") === 3 && countWords("") === 0);
check("split on blank lines", splitParagraphs("a b\n\nc d\n\n\ne").length === 3);
check("split on single newlines when no blank lines", splitParagraphs("a\nb\nc").length === 3);
check("paragraph joined lines", splitParagraphs("hello\nworld\n\nnext")[0] === "hello world");
const para = "Mei said, \u201CI can\u2019t do it\u201D  and left.";
check("quote exact", findQuoteInParagraph("abc def ghi", "def").text === "def");
const hit = findQuoteInParagraph(para, "\"I can't do it\" and left");
check("quote matches curly vs straight + spacing, returns the REAL text", hit && hit.text === "\u201CI can\u2019t do it\u201D  and left", hit);
check("quote case-insensitive", findQuoteInParagraph("The Cat sat", "the cat").text === "The Cat");
check("quote not found", findQuoteInParagraph("abc", "xyz") === null);
const L = locateQuote(["first one", "second two"], 1, "second");
check("locateQuote re-points a mis-numbered paragraph", L && L.paragraphIndex === 2 && L.relocated);

// --- normalizeGrade
const good = normalizeGrade(gradeReply());
check("normalizeGrade accepts a good reply", good.content.band === 4 && good.log.length === 3 && good.areas.organisation.band === 4);
const throws = (fn) => { try { fn(); return false; } catch (e) { return e.category === "malformed_response"; } };
check("rejects missing area", throws(() => { const g = gradeReply(); delete g.areas.organisation; normalizeGrade(g); }));
check("rejects band 7", throws(() => { const g = gradeReply(); g.content.band = 7; normalizeGrade(g); }));
check("rejects empty feedback", throws(() => { const g = gradeReply(); g.areas.topic_relevance.strengths = ""; normalizeGrade(g); }));
check("rejects bad litmus verdict", throws(() => { const g = gradeReply(); g.litmus.verdict = "??"; normalizeGrade(g); }));
check("rejects non-object", throws(() => normalizeGrade("hello")));
const odd = normalizeGrade(gradeReply({ log: [{ kind: "language", tag: "[Tense]", paragraph_index: 1, quote: "q", correction: "c", rule: "r" }, { tag: "nonsense", paragraph_index: 1, quote: "q", correction: "c" }] }));
check("odd tags: known mapped, unknown dropped", odd.log.length === 1 && odd.log[0].tag === "tense");

// --- guard-rails
const mk = (over) => normalizeGrade(gradeReply(over));
let g = applyGuardrails(mk(), ESSAY);
check("total = content + language, recomputed", g.total === 27 && g.content.score + g.language.score === g.total);
check("unmatched quote is dropped, others kept", g.log.length === 2 && g.warnings.includes("dropped_log_item_unmatched_quote"));
check("matched quotes carry the real text", g.log.every((x) => ESSAY[x.paragraph_index - 1].includes(x.quote)));
g = applyGuardrails(mk({ picture_integration: { verdict: "Missing", explanation: "none" } }), ESSAY);
check("missing picture caps content at band 3 and clamps score", g.content.band === 3 && g.content.score <= 12 && g.warnings.includes("picture_missing_cap"));
g = applyGuardrails(mk({ litmus: { verdict: "Problematic", one_sentence_test: "A stranger fixes everything.", relevance_trap: true, trap_reasons: ["convenient_stranger"] } }), ESSAY);
check("relevance trap caps Topic & Relevance at 3", g.areas.topic_relevance.band === 3 && g.warnings.includes("relevance_trap_cap"));
g = applyGuardrails(mk({ content: { score: 18, band: 5 } }), ESSAY);
check("band 5 vs sub-areas of 4 is allowed (within 1)", g.content.band === 5 && g.content.score === 18);
const inflated = mk({}); for (const k of Object.keys(inflated.areas)) inflated.areas[k].band = 2; inflated.content = { score: 17, band: 5 }; inflated.language = { score: 17, band: 5 };
g = applyGuardrails(inflated, ESSAY);
check("inflated bands pulled back to the sub-area bands", g.content.band === 2 && g.language.band === 2 && g.total <= 16 && g.warnings.includes("content_band_clamped"), g.warnings);
const short = ["Only a short composition of about twenty words here, nothing much more than that really, sorry."];
g = applyGuardrails(mk({}), short);
check("under 150 words caps both parts at band 2", g.content.band === 2 && g.language.band === 2 && g.total <= 16, [g.content, g.language]);
const mid = Array.from({ length: 5 }, () => new Array(40).fill("w").join(" ")); // 200 words
g = applyGuardrails(mk({}), mid);
check("150-249 words caps content at 3 only", g.content.band === 3 && g.language.band === 4);
check("score always inside its band range", [1, 2, 3, 4, 5].every((b) => { const x = mk({ content: { score: 1, band: b } }); const r = applyGuardrails(x, ESSAY); return r.content.score >= BAND_RANGES[r.content.band][0] && r.content.score <= BAND_RANGES[r.content.band][1]; }));
const before = JSON.stringify(mk());
const m0 = mk(); applyGuardrails(m0, ESSAY);
check("guard-rails do not mutate the model's object", JSON.stringify(m0) === before);
check("custom caps respected", applyGuardrails(mk({}), mid, { softCapWords: 100 }).content.band === 4);

// --- user message
const um = buildGradeUser({ topic_title: "Being Courageous", pictures: ["A", "B"], picture_used: 2, paragraphs: ["one", "two"] });
check("grade user message numbers paragraphs and names the picture", /\[P1\] one/.test(um) && /\[P2\] two/.test(um) && /Picture 2/.test(um) && /Picture 1: A/.test(um));

// --- OCR
const oc = normalizeOcr({ paragraphs: ["a [illegible] b", "c"], legibility: "good" });
check("ocr counts illegible words", oc.illegible_count === 1 && oc.legibility === "poor" || oc.legibility === "good");
const bad = normalizeOcr({ paragraphs: ["x ".repeat(30) + "[illegible] ".repeat(10)], legibility: "good" });
check("ocr: many unreadable words forces poor", bad.legibility === "poor");
check("ocr: empty rejected", throws(() => normalizeOcr({ paragraphs: [] })));

// --- model essay
const me = normalizeModelEssay(modelReply(430));
check("model essay words counted by us", me.word_count > 400 && me.word_count < 460, me.word_count);
check("model essay needs >=4 paragraphs", throws(() => normalizeModelEssay({ paragraphs: ["a", "b"], vocab_bank: [] })));
const mkp = () => ({});
let calls = 0;
const fin1 = await finalizeModelEssay(normalizeModelEssay(modelReply(300)), { run: async () => { calls++; return modelReply(430); } }, mkp);
check("short essay regenerated once and the better one used", calls === 1 && fin1.word_count >= 380);
let thrown = false;
try { await finalizeModelEssay(normalizeModelEssay(modelReply(200)), { run: async () => modelReply(210) }, mkp); } catch (e) { thrown = true; }
check("hopelessly short essay rejected", thrown);
const fin2 = await finalizeModelEssay(normalizeModelEssay(modelReply(360)), { run: async () => { throw new Error("down"); } }, mkp);
check("usable-but-short essay kept if the retry fails", fin2.word_count >= 350);

// --- Maturity & Finesse (advisory, never scored)
const withM = (m) => normalizeGrade(gradeReply({ maturity: m }));
check("prompt carries the maturity lens and section 2B", /Maturity & Finesse Lens/.test(GRADING_PROMPT) && /2B\. Maturity & Finesse/.test(GRADING_PROMPT));
check("grade JSON shape asks for maturity, model essay prompt asks for restraint", /"maturity"/.test(GRADE_SYSTEM) && /Show maturity and finesse/.test(MODEL_SYSTEM));
check("external prompt includes the maturity lens", /Maturity & Finesse Lens/.test(buildExternalPrompt()) && /2B/.test(buildExternalPrompt()));
const mat = good.maturity;
check("normalizeMaturity keeps four lenses, overall, try_next and examples", mat && Object.keys(mat.lenses).length === 4 && mat.lenses.finesse.rating === "Needs Work" && mat.examples.length === 3 && mat.try_next.length > 5);
check("a missing maturity section is null, not an error", normalizeGrade(gradeReply({ maturity: undefined })).maturity === null);
check("a malformed maturity section is dropped, grading still succeeds", withM({ overall: "ok", lenses: {} }).maturity === null && withM("nonsense").maturity === null);
check("a lens with an unknown rating drops the section", (() => { const m = JSON.parse(JSON.stringify(gradeReply().maturity)); m.lenses.realism.rating = "???"; return withM(m).maturity === null; })());
check("ratings are mapped from loose wording", (() => { const m = JSON.parse(JSON.stringify(gradeReply().maturity)); m.lenses.realism.rating = "[Needs Work]"; m.lenses.finesse.rating = "developing"; const r = withM(m).maturity.lenses; return r.realism.rating === "Needs Work" && r.finesse.rating === "Developing"; })());
check("examples: unknown type, missing quote, or problem without a rewrite are dropped", (() => { const m = JSON.parse(JSON.stringify(gradeReply().maturity)); m.examples = [{ type: "weird", quote: "a", why: "b", better: "c" }, { type: "overdone", quote: "", why: "b", better: "c" }, { type: "cliche", quote: "q", why: "w", better: "" }, { type: "Over-Complicated", paragraph_index: 1, quote: "q", why: "w", better: "simpler" }]; const e = withM(m).maturity.examples; return e.length === 1 && e[0].type === "over_complicated"; })());
check("at most 4 examples", (() => { const m = JSON.parse(JSON.stringify(gradeReply().maturity)); m.examples = Array.from({ length: 9 }, () => ({ type: "overdone", quote: "q", why: "w", better: "b" })); return withM(m).maturity.examples.length === 4; })());
const gm = applyGuardrails(mk(), ESSAY);
check("maturity quotes are checked against the pupil's text; unmatched ones are dropped", gm.maturity.examples.length === 2 && gm.maturity.examples.every((x) => ESSAY[x.paragraph_index - 1].includes(x.quote)) && gm.warnings.includes("dropped_maturity_example_unmatched_quote"));
const noMat = applyGuardrails(mk({ maturity: undefined }), ESSAY);
check("no maturity: guard-rails still run and marks are unchanged", noMat.maturity === null && noMat.total === gm.total);
const harsh = applyGuardrails(mk({ maturity: { ...gradeReply().maturity, lenses: Object.fromEntries(["language_restraint", "plot_control", "realism", "finesse"].map((k) => [k, { rating: "Needs Work", comment: "Needs plenty of work here." }])) } }), ESSAY);
check("maturity ratings NEVER change the bands or marks", harsh.total === gm.total && harsh.content.band === gm.content.band && harsh.language.band === gm.language.band);
const mu = buildModelUser({ topic_title: "T", pictures: [], paragraphs: ESSAY }, gm);
check("model-essay prompt receives the maturity finding", /Maturity & finesse/.test(mu) && /Habit to model/.test(mu));
check("model-essay prompt omits it cleanly for older grades", !/Maturity & finesse/.test(buildModelUser({ topic_title: "T", pictures: [], paragraphs: ESSAY }, { ...gm, maturity: null })));

// ---- blind picture marking + positive marking ----
{
  const um2 = buildGradeUser({ topic_title: "T", pictures: ["A", "B"], picture_used: 1, paragraphs: ["one"] });
  check("the selected picture is a feedback-only note, placed after the composition", /FEEDBACK-ONLY NOTE/.test(um2) && um2.indexOf("[P1] one") < um2.indexOf("FEEDBACK-ONLY NOTE") && !/PICTURE THE STUDENT SAYS THEY USED/.test(um2));
  check("rubric: no penalty for a different, extra or better-fitting picture; positive marking", /never penalise a student for the picture they selected/i.test(GRADE_SYSTEM) && /give the higher band/i.test(GRADE_SYSTEM) && /Never penalise the picture the student selected/.test(buildExternalPrompt({})));
}

summary("grading");
