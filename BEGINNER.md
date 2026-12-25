# Knowlix AI — Beginner Setup & Operations Guide

Welcome to **Knowlix AI**, a multi-occupation knowledge assistant designed for teams and individuals working across operations, manufacturing, engineering, healthcare administration, education, research, finance, HR, sales, customer support, construction, and general office work.

This guide explains everything in plain language. **Never paste passwords, API keys, or secret tokens into chat.**

---

## 1. How Knowlix AI Works

Knowlix AI uses real **Retrieval-Augmented Generation (RAG)**:
1. You upload or paste documents (or approve public web pages) inside a private **workspace**.
2. The server validates the file type and header, extracts text (keeping original and cleaned text separately), and splits it into section-aware passages (**chunks**).
3. When Gemini is configured, each chunk is converted into a 768-dimensional semantic embedding (`gemini-embedding-2`, version `v1-768d`).
4. When you ask a question, Knowlix AI strictly filters to **only** the workspaces and sources you are authorized to access, combines **keyword scoring + semantic similarity** using **Reciprocal Rank Fusion (RRF)**, and sends only those approved excerpts to Gemini (`gemini-helium` by default).
5. Every inline citation (like `[1]`) is checked on the server to confirm the quote actually exists in the source excerpt before showing it to you.

> **Important disclaimer:** Knowlix AI is a research and productivity tool. Its AI outputs are labeled as **AI-generated drafts** for human review and do **not** replace licensed legal, medical, engineering, or financial professionals.

---

## 2. The 4 Environment Variables (`.env.example`)

Configure these inside your hosting provider's **Environment Variables / Secrets** panel (or a local `.env` file that you never commit to Git):

| Variable Name | Who can see it? | What it does |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser + Server | Your Supabase project URL (e.g. `https://xxxx.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser + Server | Your Supabase public anon/publishable key. |
| `SUPABASE_SECRET_KEY` | **Server ONLY** | Your privileged Supabase service-role key. Never expose this in frontend code. |
| `GEMINI_API_KEY` | **Server ONLY** | Your Google AI / Gemini API key used by the Express server for Q&A, OCR, transcription, and embeddings. |

Optional server-only variable:
- `SESSION_SECRET`: Random 32+ character string used to sign session and expiring file links (recommended for production).

---

## 3. Running Locally

1. Install dependencies: `npm install`
2. Start the development server: `npm run dev` (serves on port `3000`).
3. Register an account on the sign-in screen. Knowlix AI automatically creates a fictional **manufacturing/operations sample workspace** (*Apex Line-4 Cooling Operations*) with drafts, contradictions, a scanned log, a spreadsheet, and notes so you can explore safely.
4. Build for production: `npm run build`
5. Run automated checks:
   - Type check: `npm run lint`
   - Tests: `npx tsx --test tests/knowlix.test.ts`

---

## 4. Setting Up Supabase (`SETUP.sql`)

Until Supabase environment variables are configured, Knowlix AI stores data locally on the server inside `.knowlix-data/` so you can test every workflow immediately.

To prepare your Supabase project for production:
1. Create a free or paid project at [supabase.com](https://supabase.com).
2. Open the **SQL Editor** inside your Supabase dashboard.
3. Paste the entire contents of `SETUP.sql` from this repository and click **Run**. It is **idempotent** (safe to run more than once).
4. This sets up:
   - PostgreSQL extensions (`pgcrypto`, `vector`, `pg_trgm`)
   - All 20 tables with **Row Level Security (RLS)** enabled
   - `source_chunks` with `vector(768)` embeddings + HNSW index + full-text GIN index
   - `match_workspace_chunks` hybrid search function
   - Private storage buckets: `workspace-originals` and `workspace-exports`
5. Copy your URL and keys into your hosting provider's Secrets panel (never into chat).

> **Honest status note:** While `SETUP.sql` provisions the full Supabase PostgreSQL, pgvector, RLS, and private Storage architecture and the server detects Supabase environment variables, the current runtime server adapter in `server/store.ts` still reads/writes `.knowlix-data/store.json`. Before launching publicly to multi-user production traffic, wire a live Supabase query adapter into `server/store.ts` (replacing the file-backed store) and enable Supabase email confirmation/SMTP in the Supabase Auth dashboard.

---

## 5. Backups, Quotas, and Costs

- **Local backups (`.knowlix-data/`):** Regularly copy the `.knowlix-data/` folder to encrypted backup storage if using local mode. Never commit it to Git (it is already in `.gitignore`).
- **Supabase backups:** Enable automated daily database backups and Point-in-Time Recovery (if on a paid Supabase plan).
- **Account export:** Any user can download a portable JSON copy of their profile, settings, workspaces, chats, and reports from **Settings → Export Account Data** (password hashes and keys are never included).
- **Gemini quotas & costs:** Grounded Q&A uses `gemini-helium` by default. For lower cost or faster triage, switch to `gemini-3.5-flash-lite` in **Settings → AI Model Selection**. Only use `gemini-4-neon` when you have a paid billing tier enabled. Monitor usage and set spend alerts in your Google Cloud / AI Studio billing console.

---

## 6. Safe Key Rotation

If you suspect a key was leaked or want to rotate keys on a schedule:
1. Generate a **new** `GEMINI_API_KEY` (or Supabase secret key) in your provider console.
2. Update the value in your hosting provider's **Environment Variables / Secrets** panel.
3. Restart or redeploy the app and click **Test Connection** inside **Settings → AI Model Selection**.
4. Revoke/delete the **old** key only after the new one succeeds.

---

## 7. Supported & Unsupported File Formats

- **Supported:** `.pdf` (text and scanned), `.docx`, `.txt`, `.md` / `.markdown`, `.csv`, `.xlsx` / `.xls`, `.png`, `.jpg` / `.jpeg`, `.webp`, `.mp3`, `.wav`, `.m4a`, `.ogg`, `.mp4`, `.webm`, pasted text, and authorized public HTTP/HTTPS web pages.
- **Explicitly rejected:** Legacy `.doc`, `.ppt` / `.pptx`, `.zip`, executables (`.exe`, ELF, Mach-O), encrypted/corrupt files, and files exceeding 25 MB. File headers ("magic bytes") are checked on upload.

---

## 8. Troubleshooting

| Problem | Likely Cause | Fix |
| --- | --- | --- |
| AI answers say `GEMINI_API_KEY is not configured` | Server key missing | Add `GEMINI_API_KEY` in your hosting Secrets panel and restart the server. Use **Local Search** in the meantime. |
| AI returns `429` or rate-limit error | Quota hit | Wait briefly or switch to **Gemini 3.5 Flash-Lite** in Settings. |
| Website import fails | Login-protected page, dynamic JS site, or private IP | Only public HTTP/HTTPS pages without login are supported. Private/localhost URLs are intentionally blocked. |
| Scanned PDF says "Review" | Unclear text or missing value | Open the source in **Source Viewer → Correct**, verify against the original page, save, and reprocess. |
| "Read-only" error when uploading | Your workspace role is `viewer` | Ask a workspace `owner` or `admin` to change your role to `editor` in **Settings**. |
| Session resets after server restart | `SESSION_SECRET` not set | Set a fixed random `SESSION_SECRET` in your server environment so sessions remain valid across restarts. |

---

## 9. Testing: Simulated vs. Live

Running `npx tsx --test tests/knowlix.test.ts` cleanly separates:
- **Unit & Simulated Tests:** Password hashing, HMAC tokens, magic-byte validation, SSRF IP blocking, prompt-injection framing, rate limiting, secret-redacting logs, extraction/chunking, Hindi & English hybrid retrieval, strict quote verification, workspace RBAC isolation, deletion purge, account export redaction, and account deletion.
- **Live Integration Tests:** Live Gemini ping and live Supabase environment checks. These automatically report as **skipped** when API keys or database credentials are not set in the current environment.

---

## 10. Unfinished Items & Pre-Launch Review Checklist

Before opening Knowlix AI to external paying customers, plan to complete:
1. **Live Supabase Runtime Adapter:** Switch `server/store.ts` from `.knowlix-data/store.json` to live `@supabase/supabase-js` queries, pgvector RPC (`match_workspace_chunks`), Supabase Auth emails, and private Storage signed URLs.
2. **Third-Party Integrations:** Connectors for Google Drive, Slack, SharePoint, Notion, or SSO/SAML are intentionally not faked and would require OAuth setup per provider.
3. **Production Observability & Queue Worker:** Replace the in-memory sliding-window rate limiter and job poller with a shared store (such as Redis/Upstash or a dedicated Supabase worker) when scaling across multiple server instances.
4. **Legal & Compliance Review:** Have qualified legal counsel review your privacy notice, terms of service, data-processing agreements, and regional rules (e.g., GDPR/CCPA/DPDP) before claiming regulatory compliance. Knowlix AI does **not** make fake GDPR, HIPAA, or SOC 2 claims.
5. **Operator Contact:** Replace the placeholder contact (`support@knowlix.example`) with your real support email via configuration before launch.
