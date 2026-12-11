// Canned AI replies + a fetch stand-in for the providers.
const words = (n) => new Array(n).fill("word").join(" ");
export const para = (i) => `Paragraph ${i}: The rain fell on the school field while Mei Lin walked slowly. She did not know what to say, and the picture of the crowded hall stayed in her mind. ${words(30)}.`;
export const ESSAY = [1, 2, 3, 4, 5, 6].map(para); // ~330 words of student text
export const ESSAY_TEXT = ESSAY.join("\n\n");

export const gradeReply = (over) => Object.assign({
  assumptions: null,
  litmus: { verdict: "Strong", one_sentence_test: "Mei Lin chooses to speak up even though she is afraid.", relevance_trap: false, trap_reasons: [] },
  picture_integration: { verdict: "Integral", explanation: "The hall scene is the climax." },
  plot_continuity_issues: [],
  confidence: { percent: 88, reasons: [] },
  content: { score: 14, band: 4 }, language: { score: 13, band: 4 },
  areas: Object.fromEntries(["topic_relevance", "interest_development", "accuracy_of_language", "vocabulary_sentence_structures", "organisation"].map((k) => [k, { band: 4, strengths: "A clear strength in this area.", why_this_band: "Mostly secure.", how_to_level_up: "Add more precise detail." }])),
  good_phrases_quoted: ["the rain fell on the school field"],
  show_dont_tell_rewrites: [{ original: "She was nervous.", rewrite: "Her palms were slick against the paper." }, { original: "She was sad.", rewrite: "Her shoulders sagged." }],
  examiner_summary: "A confident story with a clear choice at the climax; sharpen the verbs to reach the next band.",
  maturity: {
    overall: "Your story is believable and stays focused on one problem; a few spots lean on telling.",
    lenses: {
      language_restraint: { rating: "Strong", comment: "You mostly use plain, exact words." },
      plot_control: { rating: "Developing", comment: "One clear problem, but the ending is wrapped up very fast." },
      realism: { rating: "Strong", comment: "Mei Lin reacts the way a real pupil would." },
      finesse: { rating: "Needs Work", comment: "Feelings are named instead of shown." },
    },
    examples: [
      { type: "strength", paragraph_index: 1, quote: "The rain fell on the school field", why: "A plain, concrete opening.", better: "" },
      { type: "overdone", paragraph_index: 2, quote: "She did not know what to say", why: "Plain is fine here, but it tells the feeling.", better: "She opened her mouth and nothing came out." },
      { type: "unrealistic", paragraph_index: 3, quote: "THIS MATURITY QUOTE IS NOT IN THE ESSAY", why: "x", better: "y" },
    ],
    try_next: "Pick one moment and slow it down with what Mei Lin does with her hands.",
  },
  log: [
    { kind: "language", tag: "tense", paragraph_index: 2, quote: "She did not know what to say", correction: "She had not known what to say", rule: "Use past perfect for earlier events." },
    { kind: "craft", tag: "show-not-tell", paragraph_index: 3, quote: "the crowded hall", rewrite: "the hall, packed shoulder to shoulder", why: "Concrete detail." },
    { kind: "language", tag: "spelling", paragraph_index: 1, quote: "THIS QUOTE IS NOT IN THE ESSAY", correction: "x", rule: "x" },
  ],
}, over || {});

export const modelReply = (wordsTotal) => {
  const per = Math.round(wordsTotal / 6);
  return {
    title: "The Speech", adaptation_note: "Works for Overcoming Fear and Doing What Is Right.",
    paragraphs: [1, 2, 3, 4, 5, 6].map((i) => ({ text: `Model paragraph ${i}. ` + words(per - 3), techniques: i === 1 ? [{ tag: "opening-hook", note: "Starts mid-action." }] : [] })),
    vocab_bank: Array.from({ length: 10 }, (_, i) => ({ word: "word" + i, meaning_in_context: "a meaning " + i })),
  };
};
export const ocrReply = (over) => Object.assign({ title: null, paragraphs: ESSAY, illegible_count: 0, uncertain_count: 0, legibility: "good", notes: null }, over || {});

const resp = (ok, status, body) => ({ ok, status, headers: { get: () => null }, text: async () => JSON.stringify(body || {}), json: async () => body || {} });
// state: { mode: "ok"|"down", grade, essayWords, ocr } ; records every call in state.calls
export function makeFetch(state) {
  state.calls = [];
  return async (url, init) => {
    const u = String(url);
    const body = init && typeof init.body === "string" ? init.body : "";
    const j = body ? JSON.parse(body) : {};
    const system = (j.messages && j.messages[0] && j.messages[0].content) || (j.systemInstruction && j.systemInstruction.parts[0].text) || "";
    const stage = /transcription engine/.test(system) ? "ocr" : /now writing ONLY Section 4/.test(system) ? "model" : /Perform ONLY Sections 1, 2, 2B and 3/.test(system) ? "grade" : "other";
    const provider = u.includes("generativelanguage") ? "gemini" : u.includes("groq") ? "groq" : u.includes("openrouter") ? "openrouter" : "other";
    state.calls.push({ url: u, stage, provider, body });
    if (provider === "gemini" && (state.geminiMissing || []).some((m) => u.includes("/models/" + m + ":"))) return resp(false, 404, { error: { code: 404, message: "models/x is not found for API version v1beta", status: "NOT_FOUND" } });
    if (state.mode === "down" || (state.failProviders && state.failProviders.includes(provider))) return resp(false, 500, { error: "boom" });
    let payload;
    if (stage === "ocr") payload = typeof state.ocr === "function" ? state.ocr() : state.ocr || ocrReply();
    else if (stage === "grade") payload = typeof state.grade === "function" ? state.grade() : state.grade || gradeReply();
    else if (stage === "model") {
      if (state.modelDown) return resp(false, 500, {});
      const w = typeof state.essayWords === "function" ? state.essayWords(state.calls.filter((c) => c.stage === "model").length) : state.essayWords || 430;
      payload = modelReply(w);
    } else return resp(false, 400, {});
    const text = JSON.stringify(payload);
    if (provider === "gemini") return resp(true, 200, { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });
    return resp(true, 200, { choices: [{ message: { content: text }, finish_reason: "stop" }] });
  };
}
