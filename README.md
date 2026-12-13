# Plain Ink Lab - PSLE Composition Coach v1.6.3

A B2C web-app for Primary 5-6 pupils (and their parents). Type a composition, or photograph handwritten foolscap, and get:

- a **mark out of 36** (Content /18 + Language & Organisation /18) with bands for the five sub-areas,
- positive-first feedback per area, the **theme litmus test**, **picture integration** check and plot-logic check,
- an **interactive highlighted essay** (language fixes and craft suggestions you can tap, and tick off as fixed),
- a **Band 5 model essay** (400-450 words) with technique tags, a vocabulary bank and a topic-adaptation note,
- and, when the teacher adds one, a **second marking from a separate (external) AI** on its own tab.

**Credits cannot be bought.** A pupil gets the sign-up credit(s) and the teacher adds more (teacher console > Pupils > +/- credits). There is no payment code, page, setting or table anywhere.

Built in the same style as **Just a Chit-Chat v8.0.4**: one Cloudflare Worker, D1 + KV, the same provider-aware AI chain, the hidden teacher sign-in (user name and password are Worker secrets), a scheduled job, plain-Node tests against real SQLite, and **no build step at deploy time**.

---

## What is in the box

```
src/index.js          Worker: page, JSON API, marking pipeline, credits, R2 clean-up, teacher console API, scheduled job
src/ai.js             AI layer: error taxonomy, health + cooldown, Gemini/Groq/OpenRouter/Workers AI, runChain(), ai_stats
src/grading.js        Prompts, shape checks, score guard-rails, quote matching, model-essay checks (pure functions)
src/prompts.js        GENERATED - your grading prompt, word for word
src/frontend.js       GENERATED - the whole page
src/seed-topics.js    5 starter topics x 3 picture descriptions (original, not MOE material)
src/vulgarity-list.js copied from Chitchat (masks rude display names / custom topics)
prompts/grading-prompt.md   <- edit the grading prompt HERE
web/page.html               <- edit the page HERE
tools/build.mjs       embeds the two files above into src/ (run `npm run build`; `npm run deploy` does it for you)
schema.sql, wrangler.toml
migrations/v0_2.sql   upgrade for an existing v0.1 database (see 'Upgrading from v0.1')
tests/                55 + 135 + 72 checks (grading, backend, page-in-jsdom)
```

### How it maps to Chitchat

| Chitchat v8.0.4 | Here |
|---|---|
| Single Worker, D1 + KV | Same. KV holds sessions + rate limits; D1 everything else; **R2 added** for handwriting photos |
| Gemini x2 -> Groq x2 -> OpenRouter free x2 -> Workers AI chain, error taxonomy, cooldowns, `ai_stats` | `src/ai.js`: same design, made generic. Models editable in Admin > Settings; **providers can be switched off** |
| Offline rule-based fallback mark | **Deliberately not copied.** A guessed composition mark would be misleading in a paid product. If every provider is down the stage is retried; after 3 failed tries the composition is failed and the credit refunded |
| `rounds` JSON column per attempt | JSON columns on `submissions` (`grade`, `model_essay`, `ocr`) |
| Auto re-mark cron | Scheduled job finishes any marking the pupil walked away from, **all the way through** (read -> grade -> model essay) |
| AI health panel | Admin > AI health (who marked what, failures by reason) |
| Hidden teacher sign-in | Same trick (this app calls it the **teacher console**). Since v1.4.1 the user name and password are the Worker secrets `admin_user` and `admin_password` |
| Tests with `node:sqlite` | Same harness (`tests/_sqlite.mjs`), plus jsdom for the page |

### What is different from the first (Workflows) handoff, and why

- **No Cloudflare Workflows, no AI Gateway.** The same three stages exist, but run Chitchat-style: the pupil's page calls `POST /api/submissions/:id/advance` and each call runs *one* stage inside its own request. A lock (`lock_until`) stops double runs and the cron finishes abandoned work. This keeps the stack identical to Chitchat (one Worker, easy to read and debug). The statuses and credit rules are exactly as in the handoff.
- **Accounts are username + password**, created with a class code or by a teacher (v1.6; no email is collected) (PBKDF2-SHA256, 100,000 iterations), not magic links, because magic links need an email provider and a consent decision (same open question as Chitchat's digest email). **There is no self-service password reset yet**: admin can set a new password from Admin > Users.
- **The credit is reserved when marking starts** (also for handwriting), refunded once if marking fails, and refunded if a composition is deleted before it is graded. (The handoff said not to charge until a poor transcript is confirmed; reserving up-front is simpler and the refund covers the walk-away case. Easy to change in `reserveCredit`'s call site.)
- **Failed -> admin "Retry" is free** for the user (the credit was already refunded) and can never refund twice.

---

## Set-up

You need: Node 20+, a Cloudflare account on the **Workers Paid** plan (password hashing is CPU-heavy, and R2 is used), and a Gemini key (it is also the only provider that can read handwriting).

```bash
cd plain-ink-lab
npm install                                   # installs wrangler (and jsdom for the tests)

# 1. storage
npx wrangler d1 create psle-coach              # paste database_id into wrangler.toml
npx wrangler kv namespace create PSLE_DATA     # paste id into wrangler.toml
npx wrangler r2 bucket create psle-coach-uploads
npx wrangler d1 execute psle-coach --remote --file=schema.sql

# 2. 24-hour photo deletion safety net (the scheduled job also deletes them)
#    Dashboard > R2 > psle-coach-uploads > Settings > Object lifecycle rules
#    "Delete objects after 1 day" for prefix  uploads/

# 3. teacher sign-in (two Worker secrets; you are prompted for the value)
npx wrangler secret put admin_user
npx wrangler secret put admin_password

# 4. AI keys (any you skip are ignored; Gemini is needed for handwriting)
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
# optional: GEMINI_API_KEY_2, GROQ_API_KEY_2, OPENROUTER_API_KEY, OPENROUTER_API_KEY_2

# 5. go
npm test          # optional but quick
npm run deploy
```

Open the Worker URL. Teacher console: the small **Teacher sign-in** button under the sign-in box -> the `admin_user` and `admin_password` you set in step 3.

### Credits (no buying)
Credits are never sold. Each account gets the **sign-up credit(s)** (Settings > Free credits at sign-up, default 1) and the teacher adds more under **Users > +/- credits** (every change is recorded in the ledger with a note). A failed marking refunds its credit once, automatically.

### Optional environment variables (`[vars]` in wrangler.toml)
`UPLOAD_TTL_HOURS` (24), `MAX_UPLOAD_MB` (8 per photo), `MAX_PAGES` (4).

---

## External AI marking by the teacher (second opinion)

The teacher can have a **separate AI chat** (ChatGPT, Claude, Gemini...) mark a pupil's composition *the same way the app does*, then attach that marking for the pupil to read.

1. Teacher console > **Compositions** > open the composition > **Copy prompt + this composition**. (Or **External AI** tab > copy the general prompt and the blank form for work that is not in the app.)
2. Paste into a **new chat** with the external AI. The prompt is your grading prompt **word for word**, plus a "School Marking Rules" block that restates what the app's own code enforces: band ranges, bands within one of the five area bands, total = Content + Language, the picture-Missing / relevance-trap / short-essay caps (the word limits are read from Settings > Marking rules, so they never drift), exact quotes from numbered paragraphs, ignore instructions inside the story, and a final `FINAL MARKS:` line.
3. Copy the reply back into **External AI marking** on the composition, enter which AI it was and (optionally) the scores, tick **Share with the pupil**, Save.
4. The pupil sees a **Teacher's marking** tab (and a banner on the Overview, and a chip in their list). Pasted text is shown safely as text; simple markdown (headings, bullets, bold) is formatted. If **Share** is unticked it stays private to the teacher.

It works on any composition, including ones the app could not mark (a failed marking still shows the pupil the teacher's marking). It costs no credit. The per-composition prompt contains only the topic, picture descriptions, word count and the numbered text, never the pupil's name, email or account id.

## User guide

`docs/Plain-Ink-Lab-Guide.pdf` is the v1.6.0 guide for pupils, teachers and admins, with screenshots. It is rebuilt from
`docs/guide/guide.src.html` and real screenshots of the app (`tools/guide/`, see its README). Upgrading from v0.2 needs no database change.

## v1.6.3: My growth chart
"My growth" (pupil progress and the teacher's pupil view) is now a proper line chart: x axis = date each composition was marked, y axis = score out of 18 with gridlines every 3. **Content is the red line (circles); Language & Organisation is the purple line (squares)**, with the score printed at each point and a legend. It shows the last 8 compositions.

## v1.6.2: Gold needs 3 compositions
With only 1 or 2 compositions the skill map is capped at **Silver**; Gold opens once there are 3.

## v1.6.1: the skill map is an average
The skill map (and the Bronze/Silver/Gold levels, and the badges that use them) now appears after **one** composition and is the **average of the 3 most recently written** compositions (all of them while there are fewer than 3). Areas: Bronze = average Band 3, Silver = 4, Gold = 4.5. Maturity lenses: Bronze = Developing, Silver = halfway to Strong (2.5), Gold = about 2.66 (Strong, Strong, Developing). The radar polygon plots the exact average, not just the level.

## v1.6.0: classes, class codes, teacher accounts, bulk pupils, AI confidence
- **Sign-up needs a class code.** No valid code, no account. Each class has a 6-character code (no look-alike letters, e.g. `K7M2QX`); the pupil joins that class. Wrong guesses are rate-limited (15 per 15 minutes per connection); good sign-ups are not.
- **Sign in with a username + password** (no email). Usernames are 3 to 20 characters: letters, numbers, `.` `-` `_`.
- **Teachers can re-roll their class code** (Classes > Re-roll code): the old code stops working at once; pupils already in the class are not affected.
- **The main admin (the Worker secrets) creates classes and teacher accounts.** Teachers get a generated temporary password and must choose their own at first sign-in. A teacher sees only the classes assigned to them: pupils, compositions, concerns, analytics, progress and password resets are all scoped. Settings, AI health and Teachers stay main-admin only. Admin > Teachers also switches teachers off, resets their password and changes their classes.
- **Bulk-create pupils** (Classes > Add pupils in bulk): paste one name per line (or `Name, username, password`). Usernames and 8-character passwords are generated, and **login cards** are printed with `https://plaininklab.englishgames.workers.dev/`, the pupil's username and password. Passwords are only shown at that moment; the Pupils tab can make a new password card any time. Teachers can also move a pupil to another class and delete a pupil.
- **AI score confidence %** (teachers only; never in anything a pupil receives): the marker states its own confidence and reasons; markings **below 80%** are flagged (Compositions list, filter, Overview count, and in the composition detail). If the guard-rails had to correct the AI's bands, its confidence is capped at 70% automatically. External AI markings carry it too. Self-reported confidence is a hint to look twice, not a measured error rate.
- **Pupils change their own password** on the account page (My account > Change my password; needs the current password; wrong guesses are rate-limited).
- **Upgrading:** new installs run `schema.sql`. v1.1 to v1.5 databases run `migrations/v1_6.sql` once; existing pupils get a generated username and no class, so reset their password (Pupils tab) or delete test accounts. **A new install has no classes: sign in as the main admin and create one before pupils can sign up.**

## v1.5.0: external AI marking counts, teacher sees the pupil's view, fairer picture marking
- **Register an external AI's marking as the official result.** In Teacher console > Compositions > a composition, tap *Copy JSON prompt + composition*, paste it into ChatGPT/Claude/Gemini, then paste its JSON reply into *Register as official marking*. It goes through the same validation and guard-rails as the coach's own marking and is stored the same way (`marked_by` = `external:<AI>`), so XP, badges, the skill map, analytics and graphs all include it. Works on failed or stuck compositions too (no extra credit is charged) and can replace an earlier marking. The old free-text paste remains as an optional "second opinion" note.
- **Teachers see what the pupil sees.** The composition detail now shows the pupil's own result screens (overview, essay with notes, feedback, model essay) above the admin tools.
- **Picture marking is blind and fair.** The picture a pupil selected is given to the AI only as a feedback-only note after the composition. Using a different, additional or better-fitting picture is never penalised; only "no supplied picture used" caps Content. Marking leans positive: between two bands, the higher is given.

## v1.4.2: Gemini "model not found" fix

Google now limits `gemini-2.5-flash` (the old default) to accounts that used it before, so new keys got 404 "model not found". The default is now `gemini-3.8-flash`. While the teacher has not chosen a model, a "not found" answer falls back automatically to `gemini-3.6-flash`, `gemini-3.5-flash-lite`, then `gemini-2.5-flash` (remembered per isolate, so only the first request pays). A saved `gemini-2.5-flash` from an earlier Settings save counts as "not chosen". A model the teacher typed themselves is never swapped. Change it any time: Teacher console > Settings > AI > Gemini model. Model names change, so check https://ai.google.dev/gemini-api/docs/models if marking ever says "model not found" again.

## v1.4.1: teacher sign-in from Worker secrets

The hidden teacher user name and password now come only from two Worker secrets, `admin_user` and `admin_password` (Settings > Variables and Secrets > type *Secret*). The built-in `palpatine` user name and the `admin_password` row in the `config` table are gone: any old row is ignored (delete it: `DELETE FROM config WHERE key='admin_password'`). Until both secrets exist, teacher sign-in answers "not set up yet". See **DEPLOY-GITHUB-CLOUDFLARE.md** to deploy from GitHub using only a browser.

## v1.4: Inky the ink-jar mascot (fun look / classic look)

No database change (one new `config` key). Pupils see **Inky** on the home screen, the marking wait, the XP banner, the redraft screen and My progress. The teacher switches the whole class between the fun look (default) and the classic look in **Settings, Look and feel**; config key `mascot_enabled` ("0" = classic), returned to pupils as `mascot` from `GET /api/me`. Inky is original artwork generated by `python3 tools/mascot/make_inky.py` into `web/inky.js`, which `tools/build.mjs` inlines into the page. Decorative only: `aria-hidden`, hidden in print, animation respects reduced motion.

## v1.3: class overview and plainer wording

No database change. The teacher **Overview** tab opens with *Class at a glance* (active pupils, pieces this week, class average, redraft rate, pupils who may need a conversation, what to teach next, weekly chart), built from the existing analytics endpoint. Wording was made plainer, empty states are friendlier, and touch devices get 44px tap targets.

## v1.2: design system, dark mode and teacher sidebar

No database change and no change to marks or behaviour. Upgrade with `npm run deploy`.

- **Design tokens:** every colour in `web/page.html` is a CSS variable with a light set and a dark set. The theme button cycles Auto / Light / Dark (`localStorage psle_theme`; Auto follows the device).
- **Fonts are self-hosted:** `web/fonts/*.woff2` (OFL) are inlined by `tools/build.mjs`, so there are no Google Fonts requests and the CSP is `font-src 'self' data:`.
- **Teacher console:** left sidebar at 1024px and wider, tabs below that; wide layout; **Present** button in Analytics (larger text, pupil emails hidden); print rules hide the sidebar.
- **Accessibility:** skip link, visible focus, `tests/a11y.test.mjs` checks contrast of every text/background token pair in both themes (WCAG AA 4.5:1) and basic page rules.
- Screenshots in the guide include desktop light and dark (`fig-40` to `fig-42`).

## v1.1: redrafts, XP, badges and teacher analytics

**Upgrading an existing v1.0 database:** run `wrangler d1 execute psle-coach --remote --file=migrations/v1_1.sql` once, then `npm run deploy`. New installs use `schema.sql` (already includes it). Nothing is lost.

- **Redraft:** a pupil can redraft a marked composition (max 2 per composition; the text must change by at least 5% of its words). It is linked by `submissions.parent_id`, keeps the topic and picture, and is always typed. Teachers can switch redrafts off entirely (Settings > "Allow pupils to redraft"; `config.redraft_enabled`, default on; the server answers 403). It costs a credit unless Settings > "A redraft costs" is set to Free (`config.redraft_cost`; refunds only ever return a credit that was actually taken).
- **XP, levels, streak, skills, badges are derived, not stored.** `src/game.js` (pure functions, `tests/game.test.mjs`) works them out from the marked compositions each time, so old compositions count from day one and nothing can drift. XP: 20 per piece, 30 per redraft + 5 per flagged error whose quoted wording is gone (max 8), 25 per habit met; only 2 pieces a day earn XP; marks and length never earn XP. Weekly streak with one forgiven missed week per 10 weeks. Nine skills (5 rubric areas + 4 Maturity lenses) at Bronze/Silver/Gold; 12 badges.
- **Habit challenge:** `habits` table. The pupil takes the "try next time" sentence for a Maturity lens; it is met by the next composition rated Strong or higher than before.
- **Pupil endpoints:** `GET /api/progress`, `POST /api/me/prefs` (hide streak), `POST|DELETE /api/habit`, `POST /api/events` (wizard step 1-4 only). **Teacher endpoints:** `GET /api/admin/analytics`, `GET /api/admin/analytics.csv`, `GET /api/admin/pupil-progress/:id`.
- **Skill map:** a radar chart of the nine skills (rings = Bronze/Silver/Gold), drawn as inline SVG with a text alternative. Full size on the pupil's My progress page and on the teacher's pupil profile; a small version beside every name in Analytics > Growth (each analytics row carries `skills`, nine levels). Clicking the small map opens the profile (`GET /api/admin/pupil-progress/:id`).
- **Analytics tab:** Growth, Class weak spots, Engagement (weekly writing, wizard drop-off from the `events` table, badge counts, a before/after reward check labelled correlation only).
- No class leaderboard in this release by design (see the scope doc).

## Topic pictures

In the teacher console (Topics) each of a topic's three pictures is a box: header **Picture N**, the **uploaded picture on the left**, the **description on the right**. Pupils see the same pairing in step 2 of the wizard.

- The **description is still required and is what the AI reads** (the AI is never sent the image). The picture is for people.
- Upload: JPEG, PNG or WebP, up to 3 MB (the page shrinks big pictures first); the Worker checks the file type and the first bytes. Stored in the existing R2 bucket under `topics/<id>`; the topic's `pictures` JSON now holds `{description, image}` (`image` = the id). No database migration.
- Pictures are served only to signed-in accounts (`GET /api/topic-images/<id>`), loaded by the page with the sign-in token.
- **Keep the R2 lifecycle rule on the `uploads/` prefix only**, never the whole bucket, or the pictures would be deleted after a day. The 24-hour photo sweep also only looks at `uploads/`.
- Replacing or removing a picture deletes the old file when the topic is saved; an upload that is never saved is removed by the scheduled job after a day. Switching a topic off keeps its pictures.
- Only upload pictures your school has the right to use.

## Maturity & Finesse feedback (new in v1.0)

A coaching section that teaches pupils to write with **maturity, realism and finesse** instead of piling on big words, heavy description or a complicated plot. It is **advisory only: it never changes a band, a mark or a guard-rail.**

- **Four lenses**, each rated Strong / Developing / Needs Work with a one-or-two sentence comment: *Language restraint* (the right word, not the biggest; thesaurus words, stacked adjectives, over-decorated similes), *Plot control* (one problem, one turning point, small cast; no melodrama, coincidences or over-neat endings), *Realism* (believable speech and reactions, clichés, feelings out of proportion, a too-perfect hero) and *Finesse* (restraint, emotion through action and detail, purposeful pacing, a quiet earned ending).
- **2-4 examples quoted from the pupil's own text** (a strength first, then anything overdone / over-complicated / unrealistic / cliché) with a simpler, more natural rewrite, plus one **"Try this next time"** habit.
- Where it shows: a card on the pupil's **Feedback** tab and a one-line teaser on the **Overview** tab. Results marked before this change have no such section and simply don't show it.
- Where it lives: the lens is in `prompts/grading-prompt.md` (Mandatory Check 4 and Output Section 2B), so the teacher's **external-AI prompt picks it up too**. The JSON field is `maturity` (`src/grading.js`: `normalizeMaturity`). It is optional: if the AI leaves it out or returns it malformed it is dropped and the marking still completes. Its quotes go through the same "must exist in the pupil's text" check as the highlighter log.
- The **model essay** is now told to show the same restraint (plain precise words, one clear problem, no melodrama, a vocabulary bank a bright Primary 6 pupil could really use) and receives the maturity finding. The "elevated Band 5 rewrite" wording in the craft log was softened to "more precise, vivid and natural", because the old wording pushed pupils towards ornament.
- `PROMPT_VERSION` is now `psle-grader-1.1`, so marks can be compared fairly with earlier ones. No database migration is needed (it is stored inside the existing `grade` JSON).
- **Not done on purpose:** it is not scored. Making it affect marks would shift every band before you have calibrated against real examiners' marks. Once you have, the natural next step is a cap, e.g. Vocabulary & Sentence Structures at Band 4 when Language restraint is Needs Work.

## Calibrate before you charge anyone (important)

The marking prompt is yours, word for word, and code guard-rails sit on top (see below), but **nobody has yet checked the AI's marks against a real examiner's**. Before launch:

1. Take 10-20 compositions you have already marked, run them through the app.
2. Compare totals and bands (teacher console > Compositions shows score, provider and guard-rail notes). The external-AI prompt above is also handy for a second opinion while you calibrate.
3. Adjust: the model order / strength (Settings > AI), the short-essay caps (Settings > Marking rules), or the prompt in `prompts/grading-prompt.md` (then bump `PROMPT_VERSION` in `src/grading.js`).

Every result stores `prompt_version` and `marked_by`, so changes can be compared fairly. A proper eval script is a good next build.

### What the guard-rails do (code, not prompt)
- Model totals are never trusted: bands are checked against the five sub-area bands (more than 1 band apart -> pulled back), scores are clamped into their band's mark range, total = Content + Language.
- Picture `Missing` -> Content capped at Band 3. A Relevance Trap -> Topic & Relevance capped at Band 3.
- Under 150 words -> both parts capped at Band 2; 150-249 words -> Content capped at Band 3 (editable).
- Every log item's quote must exist in the pupil's text (re-pointed if the model mis-numbered the paragraph, dropped if invented), so the highlighter never points at nothing.
- Replies in the wrong shape are rejected and the next provider is tried.

## Privacy and PDPA

- Handwritten photos live in R2 for **at most 24 hours** (lifecycle rule + cron sweep + removal on delete). The transcript and results stay until the user deletes them.
- Users can delete one composition, or **their whole account** (compositions, photos, credit history), from the page.
- The AI is sent only: topic, picture descriptions, the composition text (and photo pages for reading). **No name, email or account id.** Student text is treated as untrusted (prompt-injection warning in both prompts).
- Page is served with a strict CSP, no framing, no CORS. Sign-in, sign-up, submissions and concerns are rate-limited.
- Check your AI providers' data terms (some free tiers may train on inputs) and have your privacy policy reviewed; this README is not legal advice.

---

## Tests

```bash
npm test       # builds, then grading (55 checks), backend (135), page in jsdom against the real Worker (72)
```
They cover: guard-rails and quote matching; sign-up/login/rate limits; credits (double-tap, refunds, idempotency); the full typed and handwritten pipelines; provider fallback and malformed replies; model-essay failure and retry; stage locking; the 24-hour photo sweep and cron rescue; the teacher API; account deletion; the external-AI prompt and teacher-entered marking (including what the pupil can and cannot see); proof that nothing payment-related remains; and the real page (sign-up, wizard, results, highlighter fallbacks, teacher console).

## Known limits / next builds

- No password reset or email verification (needs an email provider, as with Chitchat's digest).
- There are no class lists or per-teacher accounts: the teacher console is one shared sign-in.
- Handwriting is read by Gemini only. If Gemini is down or unkeyed, handwriting is unavailable (typed still works).
- Free-tier providers are weaker markers than a top Gemini model. For a paid service put your best model first and switch weak providers off.
- Marks are AI estimates; the page says so. Not an official MOE mark.
- Ideas: eval/calibration script, progress charts across compositions (like Chitchat's skill web), weekly parent email, PDF export server-side, class/teacher accounts.

## Upgrading from v0.1

Existing database: run `npx wrangler d1 execute psle-coach --remote --file=migrations/v0_2.sql` once (adds the external-marking columns, drops the old empty payments table and setting), then `npm run deploy`. New installs just use `schema.sql`. If you set payment secrets for v0.1 you can delete them: `npx wrangler secret delete` for each.
