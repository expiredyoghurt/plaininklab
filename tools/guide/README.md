# Rebuilding the user guide

The guide (`docs/Plain-Ink-Lab-Guide.pdf`) is built from `docs/guide/guide.src.html` plus real screenshots of the app.
Nothing here is needed to run or deploy the app.

1. Once: `npm i --no-save playwright && npx playwright install chromium` (the build also uses `pdftotext`/`pdfinfo` from poppler).
2. `node tools/guide/shots.mjs` starts the real Worker and page against an in-memory database with invented sample data
   (`sample.mjs`: a pupil called Aisha, an invented story and invented AI replies), drives it with a browser and writes
   `docs/guide/shots/*.png`. No real database, pupil work or AI service is touched.
3. `node tools/guide/build-guide.mjs` turns `guide.src.html` into the PDF and fills in the contents page numbers.

If you change the app's screens, rerun steps 2 and 3. If you change the wording, edit `guide.src.html` and rerun step 3.
