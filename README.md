# PKM-PI Virtual Office

A digital headquarters for a four-person PKM-PI team and five AI employees.
You walk into an interactive 3D office, give work to AI agents from a terminal or by clicking them, and every animation reflects what the backend is really doing.

- **3D office** (React Three Fiber): reception, five offices, meeting room, coffee corner, lounge, collaboration area and a live monitoring wall.
- **Five AI employees** — Nara (Product), Raka (Operations & Partnership), Sena (Finance), Bima (Technical), Lumi (Project Coordinator). They walk to their desk, sit and type only when a real job is running; they gather in the meeting room for real scheduled meetings; they show ⏳ when waiting for approval and ⚠ when blocked.
- **Free LLMs only** — Ollama (local) first, then optional Gemini free tier, Groq free plan and verified-$0 OpenRouter models. Paid or unknown models are refused. If every provider is unavailable, jobs wait — no fake output.
- **Command Center** — 60 real commands (`/task create`, `/agent delegate`, `/finance budget`, …) with autocomplete, history, permissions and confirmation for sensitive changes.
- **3.0 — Autonomous AI workforce.** The *Agent Execution Center* turns an instruction into a plan of allowlisted tool calls (knowledge, proposal, evidence, tasks, finance, spreadsheets, documents, delegation, messaging), runs it step by step with a checkpoint after every step (safe on serverless — interrupted runs resume without repeating steps), pauses for missing input or approvals, re-opens and verifies every file it produced, and writes a final report from what actually happened. The coordinator can delegate to the other agents and consolidate their real reports.
- **PKM-PI Knowledge Base** — upload the official guide (PDF/DOCX/PPTX/XLSX/CSV/TXT/images/ZIP, drag & drop or via Telegram). Text is extracted per page with the printed page number, headings, rules (limits, prohibitions, disqualifications, dates) and the evaluation weights; tables and unreadable pages are flagged for a person. Searchable with citations like `[KB-1 p.8 (hal. 5)]`; versions are compared and only the team leader switches the active guideline.
- **Excel Workspace** — upload .xlsx/.csv, analyse (types, missing values, duplicates, unusual values), import transactions with validation (written to the ledger only after finance approval), generate real workbooks (RAB, Realisasi, Perbandingan, Ringkasan, Bukti; evidence tracking; task tracker) with formulas, totals, filters, validation and conditional formatting — every formula is recomputed by the app after saving. Optional OneDrive/Excel Online import/export (Microsoft Graph).
- **Telegram, WhatsApp Business, Instagram (official APIs)** and an **Omnichannel Center** — linked team members command the office from Telegram/WhatsApp and receive reports and files; messages from partners are recorded, a reply is drafted, and nothing external is sent or published without approval. See *Integrations* for the setup of each.
- **Project management** — tasks, PKM-PI proposal tracker (22 sections, version history), finance (RAB, ledger, evidence uploads, 2026 budget rules), partners, operations & meetings, social media calendar with approval, technical backlog, dashboard, approvals, audit log.

> Bahasa Indonesia — ringkas: jalankan `setup-windows.bat` sekali, lalu `start-windows.bat`. Buka http://localhost:3000, buat akun admin (Fauzan), pasang Ollama + `ollama pull llama3.2:3b`, lalu undang anggota dari halaman **Team**. Semua AI gratis; tidak ada API berbayar.

---

## Cloud deployment (Vercel + Neon, no local install)

The live setup needs no Docker, PostgreSQL or Ollama on anyone's laptop. Everyone uses the same URL in a browser.

| Piece | Service (free tier) | Notes |
|---|---|---|
| App | **Vercel Hobby**, default `*.vercel.app` domain | built from the GitHub repo on every push |
| Database | **Neon Free** PostgreSQL | pooled connection string as `DATABASE_URL`, direct one as `DATABASE_URL_UNPOOLED` |
| Files (receipts, documents) | **Vercel Blob** (private store) | optional; without it uploads show "not enabled" and everything else works |
| AI | **Gemini API free tier** (priority 1), **Groq free plan** (priority 2) | Ollama stays available for local development only |

**Environment variables (Vercel → Project → Settings → Environment Variables).** Never commit them and never prefix them with `NEXT_PUBLIC_`.

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon pooled connection string (`…-pooler…/neondb?sslmode=require`) |
| `DATABASE_URL_UNPOOLED` | Neon direct connection string (used only by migrations) |
| `AUTH_SECRET` (or `APP_SECRET`) | random string, 32+ characters |
| `APP_URL` | `https://<project>.vercel.app` (optional; defaults to the Vercel production domain) |
| `LLM_FREE_ONLY` / `ALLOW_PAID_PROVIDERS` / `ALLOW_AUTOBILLING` | `true` / `false` / `false` |
| `GEMINI_API_KEY`, `GROQ_API_KEY` | optional; can also be pasted in AI Provider Settings (stored encrypted) |
| `BLOB_READ_WRITE_TOKEN` | added automatically when a Blob store is connected to the project |

**What happens on deploy.** Vercel runs `npm run vercel-build` = apply Drizzle migrations → idempotent seed (team, agents, proposal sections, budget rules, cloud provider defaults) → `next build`. Existing data is never deleted. The first visitor to `/setup` creates the administrator; the page then locks itself permanently.

**How agents run without a permanent server.** Jobs live in PostgreSQL. A job is claimed atomically (`QUEUED → RUNNING` in one SQL update, so it can never run twice), executed right after the request that queued it (Next.js `after()`, bounded to the function's 300 s limit), and its result and events are stored. Each office poll (every 3 s while the office is open) also does housekeeping: jobs interrupted by a timeout are re-queued, finished agents return to idle after the completion animation, scheduled meetings move agents to the meeting room, and requests waiting for a provider are retried once one is available. The 3D office reads all of this from the database, so animations still show only real work.

**Free-tier limits to know.** Vercel Hobby is for non-commercial use and has monthly function/bandwidth quotas; Neon Free has limited storage and compute hours and scales to zero when idle (first request after a pause takes a second or two); Gemini and Groq free tiers have per-minute and per-day request limits that change over time. None of these require a payment method; if any service asks for one, stop and do not add it.

## 4.0 — production readiness

- **OCR** (free, on the server: tesseract.js with Indonesian + English data bundled — no external service). Scanned PDF pages (pages with no text layer), JPG/PNG/WEBP photos and screenshots, and images embedded in DOCX/PPTX are read page by page in a background queue (resumable across serverless invocations). Each page keeps its OCR confidence; pages below 75 % are flagged "verify against the original" and the document is never marked *ready* while a page failed or is still pending. The Knowledge Base page viewer shows the original page image next to the extracted text.
- **Tables** in text PDFs are rebuilt from text positions (`cell | cell`) and flagged for review. **Legacy formats:** `.doc` (text extracted) and `.xls` (values read; "Convert to .xlsx" makes a new version, formatting is not carried over).
- **Excel:** native charts (column, bar, line, pie, area) written as real DrawingML charts, named ranges, pivot-style summaries, cell edits that always create a new version (the original is never overwritten; workbooks with charts/pivots/macros made elsewhere are refused for editing), version/edit history, and a verifier that recomputes formulas and checks every chart's ranges.
- **Large uploads:** files go from the browser straight to the private Blob store with a short-lived signed token (up to `MAX_LARGE_UPLOAD_MB`, default 50 MB), progress bar, cancel, automatic retry, and a SHA-256 checksum that the server re-checks together with size and real content type before the file is accepted. ZIPs are limited (50 entries, 150 MB unpacked, ratio 120). This is *not* unlimited: Vercel Blob free-tier storage/transfer quotas still apply.
- **Integration Health Center:** each provider shows *Not configured / Configuration required / Connected but unverified / Connected and verified / Permission incomplete / Token expired / Rate limited / Error*, with endpoint, authentication, permissions, webhook state, last success, last error, the admin action needed and a **safe test** (Telegram: test message to your own linked chat; WhatsApp: only inside Meta's 24-hour window; Instagram/OneDrive: read-only calls). *Verified* requires real proof — a signed webhook delivery or an accepted test — and is reset when credentials change.
- **OneDrive sync:** "Sync back to original" overwrites the OneDrive file only if it is unchanged since import (`If-Match` eTag); if someone changed it, it is reported as a conflict and nothing is overwritten. Sync history is kept per file.
- **Execution hardening:** per-tool timeouts, error classes (transient, rate-limited, input, permission, not-found, external, internal), automatic retries of transient errors from the checkpoint with the same idempotency key (a retried step reuses the file it already saved), partial completion (a failed step skips only the steps that depend on it), and a final report split into *Completed / Partially completed / Waiting approval / Blocked / Failed* with absolute file links and the evidence/guideline references found in the data. Outgoing messages are reported as "accepted by the provider API" until the provider reports delivery. Documents can be produced as DOCX, PDF or Markdown and are re-opened to check pages, required headings and content.
- **Division workflows** (Execution Center): fixed plans per member — Fauzan: proposal review vs guideline, weekly briefing + risks, cross-division executive report (DOCX + PDF); Chantika: partner report + follow-up tasks, meeting report; Dian: import & validate expenses (ledger import waits for approval), budget vs realisation; Fawwaz: backlog + testing report, requirements document.

## 4.1 — internet search, honesty, parallel agents, mobile menu

- **Internet search:** tools `web.search` / `web.read` and the command `/web search …`. Official Tavily search API — free keyless access, or an optional free Tavily key (1,000 searches/month, no credit card) under *AI Providers → Internet search*. Falls back to Wikipedia (labelled). Answers cite `[WEB-n]` and the final report lists every link. Page reading blocks private/internal addresses; web text is treated as untrusted data, and the PKM-PI guideline always has priority.
- **"Aku nggak yakin"**: every AI prompt carries an honesty rule — when the sources are not enough, the AI writes *"Aku nggak yakin soal ini — coba kamu cek sendiri ya"* and what to check; the final report collects those points under ⚠️.
- **Agents work at the same time:** up to `EXEC_CONCURRENCY` (default 3) executions run in parallel, one per agent, so delegated sub-tasks are done side by side.
- **Mobile:** hamburger button opens a side drawer menu; pages no longer overflow the screen width (checked on all 23 pages at 390 px).

## Limitations (honest list)

- Agents only use the tools listed in `src/lib/exec/tools.ts`. Internet search depends on Tavily's free limits; when it is unavailable only Wikipedia is searched.
- Free LLM output is a draft. Plans proposed by the AI are validated; when they are unusable a deterministic playbook is used. Citations are checked automatically and a document with an invented citation fails verification. Without a configured free provider (Gemini/Groq key) runs that need writing wait as *Blocked — provider* and resume automatically.
- OCR quality depends on the scan: handwriting, very small text, skewed photos and complex multi-column tables are often misread — that is why low-confidence pages are flagged. Merged/multi-line table cells may be split.
- Excel charts and named ranges are written by the app; complex Excel features (pivot tables, macros, slicers) are not created, and existing workbooks containing them are not edited (a new workbook is generated instead).
- Telegram, WhatsApp, Instagram and Microsoft Graph need your own accounts/apps; until you configure them the cards say so. WhatsApp messaging may be charged by Meta; Instagram messaging for people other than app testers needs Meta app review. Real-account behaviour of these integrations has not been tested by the developers.
- The 3D characters are procedural (not rigged GLB models). Rendering is demand-based (full frame rate only while something moves), with adaptive pixel ratio, distance LOD, instanced plants and a 2D workspace when WebGL is missing.

## 1. Requirements (local install)

| | |
|---|---|
| Windows 10/11 | the scripts target Windows; Linux/macOS work with the same npm commands |
| Node.js 20.9+ (22 LTS recommended) | `winget install -e --id OpenJS.NodeJS.LTS` |
| PostgreSQL 14+ | easiest via **Docker Desktop** (`winget install -e --id Docker.DockerDesktop`); a native PostgreSQL install also works |
| Ollama (recommended) | free local AI: `winget install -e --id Ollama.Ollama` — 8 GB RAM minimum for a 3B model |

## 2. Install and start (Windows)

1. Unzip `pkm-pi-virtual-office.zip`, open the folder.
2. Start Docker Desktop (or have a PostgreSQL URL ready).
3. Double-click **`setup-windows.bat`**. It checks Node.js and Docker, creates `.env` with a random database password and `APP_SECRET`, installs packages, starts PostgreSQL, runs migrations, seeds the team/agents/proposal/budget rules, builds the app, and offers to install Ollama.
4. Double-click **`start-windows.bat`**. It checks the configuration and the database, starts the server and opens http://localhost:3000.
5. **`stop-windows.bat`** stops the server and the database container (data is kept). **`backup-windows.bat`** writes a database dump and a zip of uploads to `backups\`.

Manual equivalent (any OS):

```bash
cp .env.example .env            # then set APP_SECRET and DATABASE_URL
docker compose up -d db         # or use your own PostgreSQL
npm ci
npm run db:migrate && npm run db:seed
npm run build && npm run start  # http://localhost:3000
```

## 3. First launch

1. **Create the administrator.** The first page asks for an email and password for the team leader (Muhamad Fauzan Al Farikhi). There are no default or shared passwords.
2. **Connect a free AI provider** (the setup wizard opens AI Provider Settings):
   - Install Ollama and pull a model. Suggested by RAM: 8 GB → `llama3.2:3b` or `qwen2.5:3b` (light model `llama3.2:1b`); 16 GB → `llama3.1:8b` or `qwen2.5:7b`.
     ```
     ollama pull llama3.2:3b
     ```
   - Type the model name in the Ollama card, **Save**, then **Run health check**. "healthy" means agents can work.
3. **Invite the team** — Team page → *Create invitation link* for Chantika, Dian and Fawwaz. Each link is shown once and is valid 7 days; send it privately. Each member picks their own email and password. Set `APP_URL` in `.env` to the address teammates use (e.g. `http://192.168.1.20:3000`) so links point to the right place.
4. Open **Office** and try:
   ```
   /agent delegate product "Review the latest project roadmap and identify risks."
   /task create --title "Prepare partner interview questions" --owner "Chantika Shinta Sonia" --priority high
   /agent ask finance "Summarize expenditure and budget status."
   ```

Tasks, proposal tracking, finance and the office all work without an AI provider; only agent jobs wait.

## 4. Free LLM providers

The provider manager tries enabled providers in the priority you set (default: Ollama → Gemini → Groq → OpenRouter). On HTTP 429/quota errors it marks the provider rate-limited, skips it, records a fallback event and tries the next one. A short `Retry-After` (≤5 s) is retried once. If nothing answers, the job is stored as `WAITING_PROVIDER`, the agent stays idle with "AI provider unavailable", and the job is re-queued automatically when a provider comes back (max 5 automatic attempts) or by `/agent retry JOB-001`.

| Provider | Key | What "free" means here |
|---|---|---|
| **Ollama** (default) | none | Runs on your computer. Models ending in `-cloud`/`:cloud` and hosted ollama.com endpoints are refused. |
| **Gemini API free tier** (optional) | [Google AI Studio](https://aistudio.google.com/apikey) | Only model IDs on the allowlist are used (defaults: `gemini-flash-latest`, `gemini-flash-lite-latest`). The API cannot report whether your Google project is on the free tier — **keep billing disabled on that project**. |
| **Groq free plan** (optional) | [console.groq.com](https://console.groq.com/keys) | Only allowlisted IDs (defaults: `llama-3.1-8b-instant`, `openai/gpt-oss-20b`). Never add a payment method. Your exact free limits are on the Groq console Limits page. |
| **OpenRouter** (optional) | [openrouter.ai](https://openrouter.ai/keys) | Only `:free` model IDs that you add to the allowlist **and** that the health check verifies at $0 from OpenRouter's public price list. Never buys credits. |

Keys can be pasted in AI Provider Settings (stored AES-256-GCM encrypted with `APP_SECRET`, never sent to the browser) or put in `.env` as `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` (these override saved keys).

Free tiers and model names change often. **Before enabling a cloud provider, check its current pricing/limits page and edit the allowlist.** Unknown models are always rejected.

`LLM_FREE_ONLY=true`, `ALLOW_PAID_PROVIDERS=false`, `ALLOW_AUTOBILLING=false` are locked: with other values the server refuses to start the agent worker and `npm run check-env` fails.

**Quota efficiency.** One job = one LLM request. Agents receive a compact, cached summary of the project database (not chat history). Finance totals, percentages and rule checks are computed by code and passed to the model. Identical active requests are de-duplicated. Short questions use the optional light model. The queue runs `AGENT_CONCURRENCY=1` job at a time by default.

## 5. What the AI may and may not do

| Without approval (internal, low-risk) | Needs a human decision (Approvals page / agent panel / `/approval approve`) |
|---|---|
| Read project records it is allowed to see; write reports | Record an expense (Finance approval) |
| Create tasks (product, operations, technical, coordinator) | Change a task's status (team leader) |
| Save drafts: social content (status *draft*), partner message drafts, technical issues | Mark a partner message as sent (operations/leader). The app never sends messages itself. |
| | Approve/publish social content (human-only; the app never posts) |

Agents are labelled as AI everywhere, never sign as a member, and are told to say when data is missing rather than invent it.

## 6. Roles

| Member | Access |
|---|---|
| Muhamad Fauzan Al Farikhi — Team Leader | everything, team management, AI provider settings, all approvals |
| Chantika Shinta Sonia — Operations / Mitra / Social | operations, partners, social media (incl. approval), Operations agent |
| Dian Aulia Febrianti — Finance | finance records and rules, finance approvals, Finance agent |
| Muhammad Fawwaz Rayyan Khalish — Technical | technical backlog/issues/deployments, Technical agent |

Everyone can create tasks, update their own tasks, edit proposal sections they own, use the Coordinator agent and upload documents.

## 7. Sharing with the team

- **Same Wi-Fi/LAN:** run on one laptop; others open `http://<that-laptop-IP>:3000`. Windows may ask to allow Node.js through the firewall. The laptop must stay on.
- **Shared server (VPS):** `docker compose --profile server up -d --build` runs PostgreSQL and the app together. Put it behind HTTPS (e.g. Caddy) and set `APP_URL=https://…`. Ollama must run on that server (needs RAM) or use the free cloud tiers.
- **Honest costs:** the software and the AI providers above are free. An always-on public server, a domain name and HTTPS hosting usually are **not** free (typical small VPS: a few US dollars per month; 4–8 GB RAM if you want Ollama on it). Free-tier hosting offers change and may sleep, limit databases, or delete idle projects — check before relying on one. Running on a team member's laptop is free but only available while it is on.

## 8. Backups

`backup-windows.bat` → `backups\pkmpi-YYYYMMDD-HHMM.dump` (+ `uploads-….zip`). Restore with Docker:

```bat
docker compose exec -T db pg_restore -U pkm -d pkmpi --clean --if-exists < backups\pkmpi-20270110-0900.dump
```

Keep `.env` safe: without the same `APP_SECRET`, saved API keys cannot be decrypted (re-enter them).

## 9. Development & tests

```bash
npm run dev              # dev server
npm run typecheck        # TypeScript
npm run lint             # ESLint
npm run test:unit        # parser, free-only policy, provider fallback, finance maths, office state machine, RBAC
TEST_DATABASE_URL=postgresql://…/pkmpi_test npm run test:integration   # real PostgreSQL; WIPES that database
npm run build
```

See `docs/TESTING.md` for the latest results, `docs/ARCHITECTURE.md` for the design and `docs/COMMANDS.md` for every command.

## 10. Project layout

```
src/app/(auth)        setup, login, invitation activation
src/app/(app)         office, dashboard, tasks, proposal, finance, partners, operations, social, tech, agents, approvals, team, providers, activity
src/app/api           commands, SSE events, office snapshot, agent panel, approvals, protected files
src/components/office 3D scene, characters, agent panel
src/lib/llm           provider adapters, free-only policy, fallback manager, health checks
src/lib/agents        orchestrator (queue/worker), context builder, actions & approvals
src/lib/commands      parser + 60 commands
src/lib/finance       deterministic budget maths & rule checks
src/lib/office        floor plan, walking graph, character state machine (pure, tested)
src/db                Drizzle schema; drizzle/ holds SQL migrations
tests/unit, tests/integration
```
