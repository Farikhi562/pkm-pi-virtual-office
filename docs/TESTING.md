# Test results

Run on 20 December 2026 in a Linux build environment (Node.js 22, PostgreSQL 16, headless Chrome).

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | ✅ no errors |
| Lint | `npm run lint` | ✅ no warnings or errors |
| Unit tests | `npm run test:unit` | ✅ 28/28 passed (6 files) |
| Integration tests (real PostgreSQL) | `npm run test:integration` | ✅ 13/13 passed |
| Production build | `npm run build` | ✅ (also builds without a `.env`, as in the Dockerfile) |
| Browser walkthrough | Playwright + Chrome (WebGL via SwiftShader) | ✅ see below |

## What the tests cover

**Unit** — command tokenizer/parser (quotes, escapes, `--key=value`, booleans, errors); free-only policy (Ollama cloud models rejected, Gemini/Groq allowlist, OpenRouter `:free` + verified $0, locked env flags); provider manager (priority order, quota → rate-limited + fallback event + next provider, short `Retry-After` retried once, all providers failing → `NoProviderAvailableError`, light model must also be free); finance maths and all 13 budget rules; walking graph and the character state machine (each real status → place/animation, idle never uses work animations); agent output parsing and permitted actions; deterministic overdue/blocked/deadline-conflict detection; role permissions.

**Integration** — idempotent seed (4 members, 5 agents, 22 empty proposal sections, 13 budget rules, 4 providers); terminal commands persist tasks; owners-only task updates; blocked tasks require a blocker and notify the leader; sensitive finance commands need `--confirm` and finance permission; unknown/incomplete commands; **with no reachable provider a job is saved as `WAITING_PROVIDER`, no result is stored, no "started"/"completed" event exists and the agent stays IDLE**; full pipeline (queue → project context → HTTP call → stored response → permitted actions only → finance approval → expense recorded → agent back to IDLE → job COMPLETED); HTTP 429 → provider rate-limited, fallback recorded, job kept pending; paid model configuration rejected; agents enter/leave the meeting room with real meeting times; duplicate active requests de-duplicated; proposal version history and owner-only editing; audit log entries.

**Browser walkthrough** — first-time setup creates the administrator; Ollama configured and health-checked; office renders in 3D with five characters; `/task create` and `/status` from the terminal; `/agent delegate product …` → character walks to the desk, sits, laptop shows the real job, activity feed streams events, completion shown, report readable with `/agent report product`; meeting scheduled with `/ops meeting add` → Lumi and Raka walk to the meeting room; research job shows the research animation; Gemini set to `gemini-2.5-pro` is refused by the settings page; invitation link → Dian activates her own account; Dian is refused the Technical agent, gets a confirmation prompt for an expense and sees no team-management controls; a used invitation link is rejected; mobile layout (390 px) renders the office, terminal and navigation.

## Not tested here — please check on your machine

- **Real LLM inference.** This build environment has no internet access to Google/Groq/OpenRouter and no Ollama models. The agent pipeline was exercised against a small local server that speaks the Ollama HTTP API (a test double, in `tests/integration`). The Ollama, Gemini, Groq and OpenRouter adapters follow each provider's documented HTTP API but were **not** called for real. First real check: install Ollama, `ollama pull llama3.2:3b`, run the health check, then `/agent ask product "Analyze our project priorities."`.
- **Windows scripts** (`setup-windows.bat`, `start-windows.bat`, `stop-windows.bat`, `backup-windows.bat`) were written for Windows 10/11 but could not be executed in this Linux environment.
- **Docker Compose / Dockerfile** were not run (no Docker daemon available). The production build without `.env` that the Dockerfile performs was verified.
- Real GPU rendering performance (tests used software WebGL).


## 3.0 results (20 December 2026, local build environment)

| Check | Result |
|---|---|
| TypeScript, ESLint | ✅ clean |
| All tests (unit + integration, real PostgreSQL) | ✅ 70/70 (10 files) |
| Production build | ✅ |

**3.0 integration tests (`tests/integration/v3.test.ts`) use the real *Panduan PKM-PI 2026* PDF** (set `GUIDE_PDF`): 40 pages ingested; BAB 1 found on PDF page 11; the proposal evaluation weights add up to 100; the TIDAK LOLOS rules are detected; tables are flagged so the document is "needs review", not silently complete; search for paid social-media ads returns `KB-1 p.8 (hal. 5)` with the Rp500.000 limit; a second version is compared and only the leader can activate it. Excel: Indonesian number formats, CSV with quoted delimiters, a 5-sheet budget workbook whose 28 formulas are all recomputed and match, and a tampered cell is detected. Execution engine: gap analysis for BAB 1 (8 tools, verified .docx with guideline citations); an AI plan containing a non-allowlisted tool is filtered; a document with an invented citation fails verification and the run is reported as not finished; missing Excel input pauses the run and it resumes after upload (duplicates and missing values reported); the coordinator delegates to four agents and consolidates their real reports; a 1 ms time slice stops between steps and the next slice resumes without repeating files; no provider → BLOCKED → resumes from the checkpoint; ledger import waits for approval and is applied only after it. Telegram: secret-token check, unknown users get one notice and no data, duplicate updates ignored, one-time link codes cannot be reused, `/status`, a request becomes an execution and the verified .xlsx is delivered exactly once. WhatsApp: signature check, verify handshake, partner message → draft reply → nothing sent until approval → sent → delivery status recorded.

**Test doubles:** the LLM is a local HTTP server speaking the Ollama API; Telegram and Meta HTTP calls are intercepted in-process. **No real Telegram, WhatsApp, Instagram or Microsoft account was contacted** — those need your credentials (Integrations page) and are untested against the live services until then.

**3D performance (headless Chrome, software WebGL — real GPUs are much faster):** page load (DOMContentLoaded) 0.1–0.4 s, ~0.5 MB transferred for the office page; JS heap 44–53 MB; idle scene renders at a capped low rate (2.6 fps measured in software rendering, Balanced) instead of continuously; full rate (≈60 frames/s) while dragging the camera; 0 frames rendered while the tab is hidden; the 2D workspace works without WebGL (mobile 390 px checked).

## 4.0 results (20 December 2026, local build environment)

| Check | Result |
|---|---|
| TypeScript, ESLint | ✅ clean |
| All tests (unit + integration, real PostgreSQL) | ✅ 90/90 (11 files) |
| Production build | ✅ (largest server function ≈ 101 MB traced incl. OCR engine + language data, under Vercel's 250 MB limit) |

**`tests/integration/v4.test.ts` (20 tests):**
- OCR on a real image-only PDF made from guide pages 11 and 13 (`tests/fixtures/scanned-guide-p11-p13.pdf`): both pages read in order with confidence > 60 %, the right text on the right page; OCR of a rendered page image (confidence > 70 %); a blank image is *not* reported as read.
- ZIP bomb rejected; `.xls` read and converted; legacy `.doc` (made with LibreOffice) read.
- Native charts (column + pie) found by the verifier and by ExcelJS, named range present; a cell edit creates version 2 while the original bytes stay identical, history recorded; pivot summary with a chart verifies.
- Direct-upload registration refuses a wrong checksum, wrong size, path traversal and content that does not match the extension; repeated registration is idempotent.
- A transient error (`ECONNRESET`) is retried from the checkpoint and the retried step does not create a second file; a failing step skips only its dependent step and the run ends **PARTIAL** with an absolute file link and a "Gagal (1)" section; PDF and DOCX outputs re-opened with pages and all required headings found.
- Workflows: Dian's budget report first **pauses** because no guideline is active, resumes on the same fixed plan after the guide is uploaded and ends with a verified workbook (≥ 2 native charts) and report; Chantika's partner report creates one follow-up task and a second run does not duplicate it; Fawwaz's backlog report flags a feature marked done without a test result; Fauzan's weekly briefing produces 2 verified files; every workflow uses only allowlisted tools.
- Integration health: a passing live check = *Connected but unverified*; a recorded signed event = *Connected and verified*; HTTP 429 = *Rate limited* with the error shown; new credentials reset verification; Meta codes 190/4/10 mapped. OneDrive: sync-back succeeds while the eTag matches; after a simulated outside change it is a conflict, nothing is overwritten, and history shows import → sync_back → sync_conflict.

**Still not tested against real accounts:** Telegram bot, WhatsApp Cloud API, Instagram, Microsoft Graph/OneDrive (all HTTP calls intercepted in tests), and real Gemini/Groq inference. Large browser uploads to Vercel Blob need a logged-in browser on the live site.
