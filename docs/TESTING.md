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
