// SAMPLE DATA for the user-guide screenshots (tools/guide). Everything here is invented: a pupil called Aisha, an invented
// composition and invented AI replies. Nothing here is real pupil work or real MOE material.
export const ESSAY = [
  "The school hall was packed with pupils and teachers. I could feel my heart thumping like a drum as I stood behind the curtain, holding my speech paper tightly. It was the final round of the storytelling competition and I was the last one to go on stage.",
  "Suddenly, I remembered the last time I forgot my lines in front of my class. Everyone laughed and I felt very embarrassed. I did not want that to happen again. My legs were shaking and I wanted to run away. Mrs Tan, my teacher, gave me a nod from the side of the stage.",
  "I took a deep breath and walk onto the stage. The bright lights made me blind for a moment. I looked at the crowd and my mind went blank. I could not say a single word. Someone in the audience coughed and I wanted to cry.",
  "Then I thought of my little brother Jun Hao who always say that brave people are not people who are not scared. They are people who still try even when they are scared. I clenched my fists and started to speak, slowly at first, then louder.",
  "Half way through, I made a mistake and said the wrong word. The audience giggled softly. My face turned red. But this time I did not stop. I smiled, corrected myself and continued until the very last sentence. My voice was shaking and I did not care anymore.",
  "When I finished, there was a loud clap from the audience. I did not win first prize but I got a certificate for being the most improved speaker. I learnt that courage is not about not being afraid, it is about doing the right thing even when you are afraid. From that day on, I was never scared of the stage again.",
];

const area = (band, strengths, why, up) => ({ band, strengths, why_this_band: why, how_to_level_up: up });

export const GRADE = {
  assumptions: null,
  litmus: { verdict: "Strong", one_sentence_test: "The narrator chooses to walk on stage and keep speaking even after her mind goes blank and she makes a mistake, so courage is shown through what she does, not just at the end.", relevance_trap: false, trap_reasons: [] },
  picture_integration: { verdict: "Integral", explanation: "The stage, the speech paper and the teacher's encouraging nod all appear at the turning point of your story." },
  plot_continuity_issues: ["In paragraph 3 your mind goes completely blank, but we are never told how your words come back in paragraph 4. Add one sentence that bridges the two moments."],
  content: { score: 12, band: 3 },
  language: { score: 10, band: 3 },
  areas: {
    topic_relevance: area(4, "You chose a moment of real courage and stayed on the theme from the first paragraph to the last. Using the stage picture at the climax was a smart choice.", "Your story is relevant and the theme is shown through a choice you make, not only through a lesson at the end.", "Make the moral at the end part of the action. Let the reader see the lesson in a final image instead of explaining it."),
    interest_development: area(3, "The mistake in the middle of your speech and the way you carry on is the most interesting part of the story. Your opening paragraph builds suspense well.", "The story has a clear problem and resolution, but several feelings are told in one line, so the tension fades.", "Slow down at the moment your mind goes blank. Add what you see, hear and feel for three or four sentences before you decide to speak."),
    accuracy_of_language: area(3, "Most of your sentences are clear and you keep a past-tense story going for long stretches.", "A few tense slips (\"walk onto the stage\"), a missing -s after \"he\", and one comma splice stop the language from being fully secure.", "Read each paragraph aloud and check every verb. Ask: did this already happen? Then it needs the past tense."),
    vocabulary_sentence_structures: area(3, "\"Heart thumping like a drum\" is a simple, fitting image, and you did not overdo it.", "Most sentences are short and plain. Feelings are named (\"embarrassed\", \"wanted to cry\") rather than shown.", "Pick two feelings and show each one with what the body does. You do not need bigger words, only more exact detail."),
    organisation: area(4, "Clear paragraphs with a hook, a problem, a turning point and an ending. Time words like \"Suddenly\" and \"Then\" link the story well.", "Good sequencing overall; the jump from paragraph 3 to 4 needs a bridge.", "Link paragraphs 3 and 4 with one sentence that shows what changed inside you."),
  },
  good_phrases_quoted: ["my heart thumping like a drum", "I clenched my fists and started to speak, slowly at first, then louder", "But this time I did not stop"],
  show_dont_tell_rewrites: [
    { original: "I felt very embarrassed.", rewrite: "My cheeks burned and I wished the floor would swallow me up." },
    { original: "I wanted to cry.", rewrite: "My throat tightened and the paper trembled in my hands." },
  ],
  examiner_summary: "You chose a brave moment and showed courage through your own actions, especially when you carried on after your mistake. To move up a band, replace 'telling' sentences with details the reader can see and feel, and check that your verbs stay in the past tense.",
  maturity: {
    overall: "Your story is believable and stays with one problem, which is a real strength. To add finesse, let the reader see the nervousness through what you do, and let the ending be quieter.",
    lenses: {
      language_restraint: { rating: "Strong", comment: "You use plain, exact words and one fitting image (\"thumping like a drum\"). You did not pile on description." },
      plot_control: { rating: "Strong", comment: "One stage, one problem, one turning point. Nothing extra is crammed in." },
      realism: { rating: "Developing", comment: "Your brother's line is a good idea, but it sounds like a poster. Real children say things in a shorter, messier way." },
      finesse: { rating: "Developing", comment: "Feelings are often named (\"embarrassed\", \"wanted to cry\"), and the last sentence announces the lesson." },
    },
    examples: [
      { type: "strength", paragraph_index: 1, quote: "I could feel my heart thumping like a drum", why: "One simple, fitting image. You did not need three.", better: "" },
      { type: "unrealistic", paragraph_index: 4, quote: "brave people are not people who are not scared", why: "A little brother is unlikely to say this word for word. It reads like a slogan, not like a child.", better: "Then I remembered what Jun Hao said after his first swimming lesson: \"I was scared, but I still jumped.\"" },
      { type: "cliche", paragraph_index: 6, quote: "From that day on, I was never scared of the stage again", why: "Nobody stops being nervous for good. A stated, tidy ending is less believable than a small, quiet moment.", better: "That night I put the certificate on my desk and read my speech once more, just for fun." },
    ],
    try_next: "In your next story, choose one feeling and show it only through what the character does or says (shaking hands, a dry throat). Do not name the feeling at all.",
  },
  log: [
    { kind: "language", tag: "grammar", paragraph_index: 4, quote: "my little brother Jun Hao who always say that", correction: "my little brother Jun Hao, who always says that", rule: "'Brother' is one person, so the verb needs -s: he says." },
    { kind: "language", tag: "tense", paragraph_index: 3, quote: "walk onto the stage", correction: "walked onto the stage", rule: "The story is in the past tense, so every action verb stays in the past." },
    { kind: "language", tag: "spelling", paragraph_index: 5, quote: "Half way", correction: "Halfway", rule: "'Halfway' is one word." },
    { kind: "language", tag: "grammar", paragraph_index: 6, quote: "afraid, it is about doing", correction: "afraid. It is about doing", rule: "Two full sentences cannot be joined with only a comma. Use a full stop or a semicolon." },
    { kind: "craft", tag: "show-not-tell", paragraph_index: 2, quote: "I felt very embarrassed", rewrite: "My cheeks burned and I wished the floor would swallow me up", why: "Shows the feeling through the body instead of naming it." },
    { kind: "craft", tag: "word-choice", paragraph_index: 3, quote: "The bright lights made me blind for a moment", rewrite: "The spotlight was so bright that the faces in front of me blurred", why: "More exact and more natural." },
    { kind: "craft", tag: "pacing", paragraph_index: 6, quote: "From that day on, I was never scared of the stage again", rewrite: "That night I put the certificate on my desk and read my speech once more, just for fun", why: "A quiet image instead of announcing the lesson." },
  ],
};

const T = (tag, note) => ({ tag, note });
export const MODEL = {
  title: "The Longest Walk",
  paragraphs: [
    { text: "Mine was the last name on the list. Behind the curtain, my speech paper had gone soft and damp in my hands. On the other side, three hundred pupils shuffled and whispered, and the hall smelled of floor polish and nervous sweat. Two years ago, I had frozen in front of my class. I could still hear the laughter, and my stomach turned over each time I thought of it. All week, I had practised in front of the bathroom mirror until my brother banged on the door and told me to hurry up.", techniques: [T("opening-hook", "Starts inside the tension, with a sound and a body detail."), T("characterisation", "One memory explains why she is afraid.")] },
    { text: "\"Next, Primary Six, Ying Xuan!\" the emcee called. In the wings, Mrs Tan caught my eye and gave the smallest of nods. I thought of slipping into the toilets and staying in a cubicle until it was all over. Instead, I pressed the paper flat against my chest and walked out into the light. My shoes squeaked on the polished floor, and every step felt longer than the one before.", techniques: [T("image-integration", "The picture's teacher and nod lead straight into the choice.")] },
    { text: "The spotlight was hot. I opened my mouth and nothing came out. Someone coughed. A chair creaked. The silence stretched until I could count my own heartbeats.", techniques: [T("dramatic-short", "Very short sentences slow time down at the climax."), T("show-not-tell", "Sounds carry the fear, not the word 'scared'.")] },
    { text: "Then I remembered Jun Hao, my little brother, after his first swimming lesson. He had stood dripping at the poolside and said, \"I was scared, but I still jumped.\" He was seven. He had not made it sound like a big deal at all.", techniques: [T("characterisation", "A believable child's line, not a slogan.")] },
    { text: "I looked down at my paper. The first line was still there, in my own handwriting. I read it aloud in a voice that did not sound like mine. Halfway through the second paragraph, I said \"quiet\" instead of \"quite\", and a few pupils giggled. My face burned. This time, I did not stop. I said the sentence again, correctly, and went on. Nobody in the hall seemed to hold it against me, though I kept waiting for someone to.", techniques: [T("restraint", "A small, ordinary mistake, handled by the character herself.")] },
    { text: "My voice shook until the last page, but it kept going. When I finished, the hall clapped, politely at first and then properly. I did not win. Mrs Tan only said, \"You were braver than last time,\" which was, I realised, the only thing I had wanted to hear.", techniques: [T("dialogue", "One line of speech carries the meaning.")] },
    { text: "On the way home, my hands were still trembling slightly. I told Jun Hao about the mistake. He shrugged. \"So? You still jumped,\" he said, and went back to his game. I laughed for the first time that day, and my hands finally went still.", techniques: [T("reflective-ending", "A quiet callback instead of a stated moral."), T("restraint", "No lesson is announced.")] },
  ],
  vocab_bank: [
    ["shuffled", "moved their feet or bodies restlessly"], ["frozen", "stood still, unable to move or speak"], ["emcee", "the person who introduces each performer"],
    ["wings", "the sides of a stage, hidden from the audience"], ["cubicle", "a small enclosed space, like a toilet stall"], ["stretched", "seemed to last a long time"],
    ["creaked", "made a short, squeaking sound"], ["giggled", "laughed in a quiet, silly way"], ["politely", "in a way that is correct but not warm"],
    ["realised", "understood suddenly"], ["trembling", "shaking slightly"], ["spotlight", "a strong, narrow light on the performer"],
  ].map(([word, meaning_in_context]) => ({ word, meaning_in_context })),
  adaptation_note: "The same storyline works for Overcoming Fear (keep the freeze and the brother's line) and for Showing Perseverance (stress the second try after the mistake). For Doing What Is Right, change the stage into a moment when she must speak up in class.",
};

// Handwriting photo (the OCR reply the fake AI returns). Two words are unclear on purpose so "Check what we read" appears.
export const OCR_PARAS = [
  "My neighbour Mdm Lim lives alone on the fifth floor of our block. Every morning she waters her plants at the corridor and always smiles at me. One day, I noticed that [illegible] her door was closed and the newspapers were piling up.",
  "I rang the doorbell many times but nobody answered. I felt worried so I ran to tell my mother. We called the police and the neighbours came. Mdm Lim had slipped in the bathroom and could not get up.",
  "After she came back from the hospital, I visited her every afternoon with a bowl of soup and we talked[?] about her old school days. I learnt that a small kindness can mean a lot to someone who is alone.",
];

export const EXTERNAL_MARKING = `## 1. Score Overview
- **Total Score:** 23 / 36
- **Content:** 12 / 18 (Band 3)
- **Language & Organisation:** 11 / 18 (Band 3)
- **Examiner Summary:** A relatable story with one clear moment of courage. The biggest lever for Band 4 is to **develop the climax**: stay inside the moment when your mind goes blank.

## 2. Detailed Rubric Area Feedback
**Area 1: Topic & Relevance** (Band 4)
- Litmus test **[Strong]**: the narrator keeps speaking despite her mistake.
- Image integration **[Integral]**: the stage scene is the turning point.

**Area 3: Accuracy of Language** (Band 3)
- Watch the tense slips ("walk onto the stage") and the missing -s in "always say".
- One comma splice in the last paragraph.

## 3. Inline Error & Craft Log
- [tense] "I took a deep breath and walk onto the stage" -> "walked"
- [show-not-tell] "I felt very embarrassed" -> "My cheeks burned and I wished the floor would swallow me up."

FINAL MARKS: Content 12/18 (Band 3) | Language & Organisation 11/18 (Band 3) | Total 23/36`;

const respond = (provider, payload) => {
  const text = JSON.stringify(payload);
  const body = provider === "gemini" ? { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] } : { choices: [{ message: { content: text }, finish_reason: "stop" }] };
  return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body), json: async () => body };
};
// A fake for the AI providers: same idea as tests/_fixtures.mjs but with the sample content above.
// state.delayGradeMs makes the grading step slow, so the "Marking in progress" screen can be photographed.
export function makeGuideFetch(state) {
  return async (url, init) => {
    const u = String(url), body = init && typeof init.body === "string" ? init.body : "";
    const j = body ? JSON.parse(body) : {};
    const system = (j.messages && j.messages[0] && j.messages[0].content) || (j.systemInstruction && j.systemInstruction.parts[0].text) || "";
    const provider = u.includes("generativelanguage") ? "gemini" : u.includes("groq") ? "groq" : "other";
    if (/transcription engine/.test(system)) return respond(provider, { title: null, paragraphs: OCR_PARAS, illegible_count: 1, uncertain_count: 1, legibility: "poor", notes: null });
    if (/now writing ONLY Section 4/.test(system)) return respond(provider, MODEL);
    if (/Perform ONLY Sections 1, 2, 2B and 3/.test(system)) {
      if (state.delayGradeMs) await new Promise((r) => setTimeout(r, state.delayGradeMs));
      return respond(provider, GRADE);
    }
    return { ok: false, status: 400, headers: { get: () => null }, text: async () => "{}", json: async () => ({}) };
  };
}
