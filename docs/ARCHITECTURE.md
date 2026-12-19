# Architecture

```
 Browser ──► Next.js (App Router, one Node process)
   │            ├─ Server components (pages)  ─┐
   │            ├─ Server actions (forms)      ├─► services (tasks, proposal, finance, partners, social, tech, approvals)
   │            ├─ /api/commands  (terminal)  ─┘        │  RBAC checks · Zod validation · activity log · notifications
   │            ├─ /api/events    (SSE)  ◄── event bus ◄─┤
   │            └─ instrumentation.ts → agent worker      │
   │                                         │            ▼
   │                                         ├─► agents/orchestrator ──► agents/context (compact DB summary, cached)
   │                                         │        │                         
   │                                         │        └─► llm/manager ──► providers: ollama | gemini | groq | openrouter
   │                                         │                 (free-only check · priority · 429/quota → rate-limit & fallback)
   └── 3D office (React Three Fiber) ◄────── SSE: agent status, job events, approvals, data changes
                                        PostgreSQL (Drizzle ORM, SQL migrations in /drizzle)
```

## Layers

- **LLM provider abstraction** (`src/lib/llm`) knows nothing about agents. `generate(request, {store})` returns text or throws `NoProviderAvailableError`. Persistence is injected (`ProviderStore`), so it is unit-tested with in-memory fakes.
- **Agent orchestration** (`src/lib/agents`) knows nothing about specific providers. Jobs are rows in `agent_jobs`; the worker (started from `instrumentation.ts`) processes the queue with `AGENT_CONCURRENCY` (default 1) and one job per agent at a time. After a restart, jobs that were running are re-queued.
- **Job lifecycle:** `QUEUED → (preflight: is a free provider ready?) → RUNNING → COMPLETED | WAITING_APPROVAL | WAITING_PROVIDER | FAILED`. The agent's visible status (`WORKING`/`RESEARCHING`) is set only after the preflight passes, so characters never animate work that is not happening. Every step writes an `agent_events` row and an SSE event.
- **Context**: each agent gets only its division's records plus deterministic analysis (overdue, blocked, deadline conflicts, finance rule checks). Cached for 60 s and invalidated whenever data changes.
- **Actions**: the model may append a JSON block of proposed actions. Each action type is checked against the agent's permission list and validated with Zod; risky ones become `approvals` rows that a human with the right role decides.
- **Real-time**: an in-process `EventEmitter` feeds `/api/events` (Server-Sent Events). The office applies agent status changes instantly and re-fetches the snapshot; other pages refresh themselves.

## 3D office

- `lib/office/layout.ts` — floor plan, workstations, meeting seats, idle spots and a small walking graph (doors + corridors, Dijkstra).
- `lib/office/behavior.ts` — state machine. `planForStatus(status)` maps the **server** status to a destination and animation (sit & type, research with a document, meeting seat, waiting ⏳, blocked ⚠, completion cheer). `chooseIdle()` picks one calm idle activity (coffee, lounge, stretch, read, chat with another idle agent) for 8–16 s; idle movement never implies work.
- `components/office/Character.tsx` — procedural characters (no external assets) with walking, sitting, typing, drinking, stretching, reading, chatting, meeting and cheering animations.
- `components/office/OfficeScene.tsx` — lights and shadows, glass partitions, furniture, laptops whose screen shows the real job, live monitoring wall, camera fly-to for rooms and agents, orbit/zoom/pan.

## Security

- Passwords: bcrypt (cost 12), minimum 10 characters with letters and digits; login throttling (5 attempts → 5 min).
- Sessions: random 256-bit token in an httpOnly SameSite=Lax cookie, stored server-side as SHA-256, 14-day expiry; deactivating a member deletes their sessions.
- First administrator is created through `/setup`, which locks itself after use. Other members activate through single-use, 7-day invitation links (only the hash is stored).
- Server-side authorisation in every service function (not only in the UI). API keys are AES-256-GCM encrypted and never sent to the browser.
- Uploads: PDF/PNG/JPEG/WEBP only, checked by file signature, size-limited, stored under random names, served only to signed-in users with `nosniff`.
- Audit: `activity_logs` records logins, every change, approvals, agent jobs and command errors.

## Deviation from the preferred stack

Prisma was the preferred ORM. Prisma downloads native query-engine binaries at install time, which could not be fetched in the environment where this was built and tested, so **Drizzle ORM** (pure TypeScript, plain SQL migrations in `drizzle/`) is used instead. Everything else follows the preferred stack: Next.js App Router, TypeScript, Tailwind, React Three Fiber, Three.js, Drei, Lucide, PostgreSQL, Docker Compose. Framer Motion animates the live activity feed over the office.
