# Social Media Studio

**FlyRank Backend AI Engineering capstone.** One blog post in → a scheduled, multiplatform social campaign out — published through a clean adapter layer with durable scheduling and idempotent publishing.

- One blog post enters as a **URL or pasted Markdown** and becomes the single source of truth.
- A **variant generator** produces one post per platform, each enforced against that platform's **constraint profile** (length, tone, hashtags).
- A human **approves, edits, or rejects** each variant. Only approved variants can be scheduled.
- A **durable scheduler** publishes each approved variant at its time slot — once, and only once, even under retries, worker restarts, or duplicate requests.
- One `SocialPublisher` **interface**, three adapters: **Telegram** (real, free — your own channel), **MockX**, and **MockLinkedIn** (record what they *would* post in a local outbox).

The heart of the grade is **idempotency**: a retried publish never creates a second post.

## Stack

| Layer | Choice |
| --- | --- |
| Language / framework | Node.js ≥ 22.5 + Express |
| Database | SQLite via built-in `node:sqlite` (no native builds, no Docker needed) |
| Real publish target | Telegram Bot API (free, no credit card) |
| Mock platforms | Your own `MockX` / `MockLinkedIn` adapters writing to a local outbox |
| Scheduler | Durable in-process worker over a SQLite job store |
| Tests | built-in `node:test` + `supertest` |

## Architecture

```
[blog post: URL or Markdown]
            |
            v
   POST /api/posts  ──►  posts table  (single source of truth)
            |
            v
   POST /api/posts/:id/variants  ──►  variant generator ──► constraint validation
            |                                                  (length · tone · hashtags)
            v
   review workflow: draft ──► approved | rejected   (PATCH/approve/reject endpoints)
            |
            v
   POST /api/variants/:id/schedule   (4xx unless approved)
            |
            v
   durable scheduler (worker, resumable after crash)        publish_attempts (history)
            |                                                    ^
            v                                                    |
   SocialPublisher interface  ──► publish (idempotency key)      |
     +-- TelegramPublisher  (real Bot API)                       |
     +-- MockXPublisher                                          |
     +-- MockLinkedInPublisher   ──► mock_outbox  (what it WOULD post)
```

## Quick start (one command)

```bash
npm install
npm start
```

Open **http://localhost:3000** — a full dashboard UI loads: ingest a post (Markdown or URL), review generated variants, approve/reject/edit, schedule, watch the worker publish, and inspect history and the mock outbox. Hit **"Load demo campaign"** to seed, approve, schedule, and publish a full campaign in one click.

Defaults run everything through the **mock adapters** (`telegram → mock`) so a reviewer can run the whole flow with zero credentials. See [Publishing to real Telegram](#publishing-to-real-telegram) to enable the live adapter.

### Seed demo data

```bash
npm run seed        # one post, variants for all platforms, approved + scheduled
npm run probes      # live walkthrough of every acceptance probe (point it at a running server)
```

## API surface

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/posts` | Ingest: `{ "url": ... }` or `{ "markdown": ..., "title": ... }` |
| `GET` | `/api/posts` · `/api/posts/:id` | List / read stored posts (source of truth) |
| `POST` | `/api/posts/:id/variants` | Generate one variant per configured platform (reads stored post only) |
| `GET` | `/api/variants` · `/api/variants/:id` | List / read variants |
| `PATCH` | `/api/variants/:id` | Edit content (re-validated against the constraint profile) |
| `POST` | `/api/variants/:id/approve` · `.../reject` | Review workflow |
| `POST` | `/api/variants/:id/schedule` | Schedule `{ "scheduled_at": ISO date }` — **4xx unless approved** |
| `GET` | `/api/schedules` · `/api/schedules/:id` | List / read schedules + their attempts |
| `POST` | `/api/schedules/:id/publish` | Publish now (idempotent — safe to hammer) |
| `GET` | `/api/publish-history` | Every publish attempt and its result |
| `GET` | `/api/mock-outbox` | What the mock adapters *would* have posted |
| `GET` | `/api/platforms` | Configured platforms, adapters, constraint profiles |
| `GET` | `/health` | Liveness |

## Constraint profiles (enforced in code)

| Platform | Max length | Max hashtags | Tone | Tone-forbidden phrases |
| --- | --- | --- | --- | --- |
| telegram | 4096 | 5 | casual | `check out my profile`, `DM me`, `sign up now` |
| x | 280 | 3 | punchy | `check out my profile`, `DM me`, `sign up now` |
| linkedin | 3000 | 3 | professional | `check out my profile`, `DM me`, `sign up now` |

A variant that breaks any rule never reaches review — the `PATCH` endpoint returns `400 validation failed: …` (probe 2).

## How idempotency works

Every schedule carries a **unique idempotency key**: `<variant-id>::<slot-time>`.

1. The scheduler claims the schedule (`pending → publishing`).
2. The adapter publishes with the key. The mock adapters store `INSERT OR IGNORE` on the key, so the platform receives the post **exactly once**; a retry returns the same provider message id.
3. The result is written to the `publish_attempts` history. A duplicate request on an already-`published` schedule returns `skipped_duplicate` and posts nothing.

**Crash recovery:** a worker that dies mid-publish leaves schedules stuck in `publishing`. On restart, `recoverInterruptedSchedules()` re-queues them. The idempotency key guarantees the retry produces zero duplicates (probe 5).

## Publishing to real Telegram (optional, free)

1. Create a bot with [@BotFather](https://t.me/BotFather) → copy the token.
2. Get your channel/group id (or `@username`), or message the bot and read the chat id.
3. Create `.env` from `.env.example` and set:

```env
TELEGRAM_BOT_TOKEN=123456:ABC...
TELEGRAM_CHAT_ID=@mychannel
ADAPTERS={"telegram":"telegram","x":"mock","linkedin":"mock"}
```

The Telegram adapter is a single `sendMessage` call. The publish record links to the live message: `https://t.me/<chat>/<message_id>`.

> Keep the token in `.env` only. `.env` is gitignored; `.env.example` ships with placeholders.

## Adapter swap (probe 6)

Swapping `telegram → mock` (or vice versa) is a **configuration change only**:

```env
# all mock
ADAPTERS={"telegram":"mock","x":"mock","linkedin":"mock"}
# telegram real
ADAPTERS={"telegram":"telegram","x":"mock","linkedin":"mock"}
```

The application talks only to the `SocialPublisher` interface (`getAdapter(platform, cfg)` in `src/adapters.js`). Adding a platform = adding one adapter + a constraint profile; zero business-logic changes. `test/adapter-swap.test.js` proves it.

## Tests

```bash
npm test     # 17 tests, all green, fully deterministic
```

The scary cases run deterministically: blocked variant, refused schedule, duplicate publish (hammer 5× → 1 post), crash recovery (worker stuck in `publishing` → 1 post), and adapter swap.

## Files

| File | What it is |
| --- | --- |
| `src/server.js` | Entry point: boots HTTP + scheduler worker |
| `src/web.js` | Express routes (the API surface above) |
| `src/db.js` | SQLite schema + queries (posts, variants, schedules, attempts, outbox) |
| `src/constraints.js` | Constraint profiles + validation (enforced in code) |
| `src/generators.js` | Template-based variant generation (reads the stored post only) |
| `src/adapters.js` | `SocialPublisher` interface + Telegram / MockX / MockLinkedIn |
| `src/publisher.js` | Idempotent publish flow + crash recovery |
| `src/scheduler.js` | Durable worker |
| `public/` | Dashboard UI (HTML/CSS/JS, served by Express — no build step) |
| `test/` | Deterministic tests for the scary cases |
| `scripts/probes.js` | Live walkthrough of all six acceptance probes |
| `EVIDENCE.md` | One proof per Definition-of-done box |
| `BUILDLOG.md` | AI-usage log (honest) |

## Known limitations

- **Telegram is at-least-once** under a crash that happens *after* Telegram accepts the message but *before* our DB commit. Telegram's API has no idempotency-key support, so a true exactly-once guarantee is impossible there; the mock adapters provide exactly-once. This is documented rather than hidden.
- The variant generator uses hand-written templates (deterministic, offline). An optional `GEMINI_API_KEY` hook can be added; enforcement of constraint profiles is independent of how text is produced.
- Single-process design: one worker. It is durable against crashes/restarts but not horizontally scaled.
- Variants are unique per (post, platform); re-generating returns the existing draft rather than overwriting.