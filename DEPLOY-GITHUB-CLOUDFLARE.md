# Deploy Plain Ink Lab from GitHub, using only a browser

No terminal, no Node, no Wrangler on your computer. You need: a GitHub account, a Cloudflare account on the **Workers Paid** plan (R2 and the password hashing need it), and a Gemini API key (https://aistudio.google.com/apikey; it is the only AI that can read handwriting).

Menu names move around now and then. If a label differs slightly, look for the nearest match.

## Part 1. Put the code on GitHub (5 minutes)

1. Unzip `the downloaded zip` on your computer. Open the unzipped `plain-ink-lab` folder.
2. On github.com click **+ > New repository**. Name it `plain-ink-lab`. Choose **Private**. Leave "Add a README" **unticked**. Click **Create repository**.
3. On the empty repository page click **uploading an existing file**.
4. Open the `plain-ink-lab` folder, select **everything inside it** (not the folder itself) and drag it into the browser. Folders keep their structure. Wait until all files are listed (about 83).
5. Click **Commit changes**.

Check: the repository front page must show `wrangler.toml`, `package.json`, `schema.sql`, `src`, `web` at the top level, not inside another folder.

## Part 2. Create the three storage pieces in Cloudflare (10 minutes)

Log in at dash.cloudflare.com.

1. **Database.** Left menu **Storage & databases > D1 SQL database > Create database**. Name: `psle-coach`. Create. On its page copy the **Database ID** (a long code with dashes) and keep it in a note.
2. **Key-value store.** **Storage & databases > KV > Create** (or Create a namespace). Name: `PSLE_DATA`. Create. Copy its **Namespace ID**.
3. **Photo bucket.** **R2 object storage > Create bucket**. Name: `psle-coach-uploads`. Create. (Cloudflare may ask you to enable R2 and add a payment method first.)
4. **Photo safety net.** Open the bucket > **Settings > Object lifecycle rules > Add rule**. Prefix: `uploads/`. Action: delete objects **1 day** after upload. Save. Do **not** apply it to the whole bucket: topic pictures are kept under `topics/`.

## Part 3. Create the tables (3 minutes)

**Use `schema.sql` only.** Do not run anything from the `migrations/` folder on a new install: those files only upgrade an old database. Running one by mistake creates just a couple of tables (`habits`, `events`) and signup then fails with "Something went wrong". If that happened, simply run `schema.sql` now: it is safe on top of them.

1. D1 > `psle-coach` > **Console** tab.
2. On GitHub open `schema.sql`, click the **Copy raw file** button.
3. Paste it all into the Cloudflare console and click **Execute**. If it complains about size, paste it in two or three pieces, in order, and execute each.
4. Run `SELECT name FROM sqlite_master WHERE type='table';` The list should include `users`, `submissions`, `topics`, `config`.

## Part 4. Point the code at your storage (3 minutes)

1. On GitHub open `wrangler.toml` and click the **pencil** (Edit).
2. Replace `REPLACE_WITH_YOUR_D1_DATABASE_ID` with the Database ID from Part 2 step 1.
3. Replace `REPLACE_WITH_YOUR_KV_NAMESPACE_ID` with the Namespace ID from step 2.
4. Leave everything else, including `name = "plain-ink-lab"`, exactly as it is. Click **Commit changes**.

These IDs are not secret, so it is safe to keep them in the repository.

## Part 5. Connect GitHub to Cloudflare (5 minutes)

1. Cloudflare dashboard > **Workers & Pages > Create application > Import a repository** (the "Connect to Git" option).
2. Authorise the Cloudflare GitHub app. Choose **Only select repositories** and pick `plain-ink-lab`.
3. Select the repository. On the settings screen:
   - **Project / Worker name:** `plain-ink-lab` (it **must match** the `name` line in `wrangler.toml`).
   - **Production branch:** `main`.
   - **Build command:** `npm run build`
   - **Deploy command:** leave the default, `npx wrangler deploy`
   - **Root directory:** leave empty.
4. Click **Save and Deploy** and wait for the build log to finish with a green **Success**. This first deploy creates the Worker, the 10-minute scheduled job and the AI binding.

## Part 6. Add the secrets (5 minutes)

Open **Workers & Pages > plain-ink-lab > Settings > Variables and Secrets > Add**. For every row choose the type **Secret** (not "Text"), enter the name exactly as shown, paste the value, then **Deploy** when asked.

| Name (exact, lowercase for the first two) | Value |
|---|---|
| `admin_user` | the teacher user name you choose |
| `admin_password` | a long teacher password you choose (not reused anywhere) |
| `GEMINI_API_KEY` | your Gemini key (needed for handwriting) |
| `GROQ_API_KEY` | optional |
| `GEMINI_API_KEY_2`, `GROQ_API_KEY_2`, `OPENROUTER_API_KEY`, `OPENROUTER_API_KEY_2` | optional |

Note: the **Build** section also has its own "Variables and secrets". Those are only for the build and the Worker cannot see them. Use the **Variables and Secrets** section of the Worker's own Settings page, as above.

## Part 7. Try it

1. On the Worker's page click its address (`https://plain-ink-lab.<your-subdomain>.workers.dev`).
2. Teacher console > **Classes** > create a class (it gets a class code). Then sign up as a pupil with that code, or use **Add pupils in bulk**, and check the sign-up credit appears. Without a class there is no way for a pupil to sign up.
3. Tap **Teacher sign-in**, enter your `admin_user` and `admin_password`. In the console open **Topics**, add a topic, then mark a test composition as a pupil.
4. If the teacher sign-in says "not set up yet", a secret is missing or misspelt (Part 6).

## Updating later

Edit any file on GitHub (pencil, then **Commit changes**) and Cloudflare rebuilds and deploys by itself in about a minute. For a new version, upload the new files on top of the old ones through **Add file > Upload files**, keeping `wrangler.toml` with your own IDs (or re-do Part 4). Secrets and your data stay as they are. Changing a password: edit the secret in Part 6 and deploy.

## If something goes wrong

| What you see | Fix |
|---|---|
| Build log: "name in your Wrangler configuration file must match the name of your Worker" | Make the Worker name and the `name` line in `wrangler.toml` identical (`plain-ink-lab`). |
| Build log mentions `REPLACE_WITH_...` or an invalid binding id | Part 4 was not done or not committed. |
| Sign-up fails with "Something went wrong" or "database has no tables yet" | Part 3 was not run on the right database (`psle-coach`). |
| Teacher sign-in: "not set up yet" | `admin_user` or `admin_password` is missing, or was added as Text, not Secret. |
| Handwriting is not read | `GEMINI_API_KEY` is missing or wrong. |
| A photo-bucket error | The bucket name must be exactly `psle-coach-uploads`. |
| Build log: `npm` problems | Check the Build command is `npm run build` and the root directory is empty. |

Keep the repository **Private** and never paste a key or password into a file on GitHub.
