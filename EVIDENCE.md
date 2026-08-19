# EVIDENCE.md

One proof per Definition-of-done box. Commands you can re-run yourself:
`npm test` (deterministic suite) and `npm run probes` (live walkthrough against `npm start`).

## 1 · Ingestion — a post enters as URL or Markdown and is stored

```text
POST /api/posts -> 201, post 0aaf2f61-6c12-48da-8626-50ded2ff7e59
```

Test `test/ingest.test.js`: `"ingest a pasted markdown post, then generate variants from the stored post only"` — asserts the stored post is the source of truth and every variant is derived from it. Also `"ingest from a URL by fetching and storing plain text"` (title + body extracted from HTML, `source_url` kept).

## 2 · Variant generation + constraint enforcement — one variant per platform, profiles enforced by code

```text
=== PROBE 1b — generate a variant for each configured platform ===
  [telegram] 209 chars, status=draft
  [x] 170 chars, status=draft
  [linkedin] 390 chars, status=draft
variants: telegram, x, linkedin -> 201

=== PROBE 2 — a rule-breaking variant is blocked BEFORE review ===
PATCH bad content -> 400: validation failed: too long: 315 chars, maximum for x is 280; too many hashtags: 5, maximum for x is 3
```

Tests: `test/constraints.test.js` — too-long blocked, too-many-hashtags blocked, tone-violation blocked, compliant passes for every platform, exact 280 boundary enforced.

## 3 · Review workflow — only approved variants can be scheduled

```text
=== PROBE 3 — schedule an unapproved variant is refused with a 4xx ===
POST schedule (draft) -> 422: variant is not approved (status: draft). Only approved variants can be scheduled.
```

Tests: `test/workflow.test.js` — unapproved → 422, rejected → 422, approved → 201. Status path `draft → approved | rejected → published` enforced in the schema and the schedule endpoint.

## 4 · Adapter layer — one interface, one real platform, two mock adapters

`src/adapters.js` exposes `SocialPublisher` (`publish({ content, idempotencyKey, db })`) implemented by `TelegramPublisher` (real Bot API, single `sendMessage`), `MockXPublisher`, and `MockLinkedInPublisher` (record to `mock_outbox`).

**Adapter swap (probe 6) is config-only** — test `test/adapter-swap.test.js` proves telegram→mock requires zero business-logic changes: with `ADAPTERS={"telegram":"telegram",…}` publishing routes to `TelegramPublisher` (fails cleanly with `TelegramPublisher is not configured` when no token is set); with `ADAPTERS={"telegram":"mock",…}` the identical flow publishes to the mock outbox.

## 5 · Idempotent publish — the same variant and slot never post two times

```text
=== PROBE 1c — hammer publish five times: exactly one post ===
  publish #1 -> ok=true, skipped=true
  publish #2 -> ok=true, skipped=true
  publish #3 -> ok=true, skipped=true
  publish #4 -> ok=true, skipped=true
  publish #5 -> ok=true, skipped=true
outbox rows for this schedule: 1 (must be exactly 1)
history: 1 success, 5 skipped_duplicate
```

Test: `test/idempotency.test.js` `"hammering publish repeatedly produces exactly one post"`. The idempotency key is `<variant-id>::<slot-time>`; the mock store dedupes with `INSERT OR IGNORE`.

## 6 · Durable scheduling — worker restart mid-batch continues with zero duplicate posts

```text
=== PROBE 5 — worker restart mid-batch continues with zero duplicate posts ===
due schedule created -> 201
worker publishes due schedule -> ok=true, skipped=false
restarted worker re-processes the same schedule -> ok=true, skipped=true
outbox rows for this schedule: 1 (must be exactly 1)
```

Automated crash proof — `test/crash.test.js` `"a worker crash mid-publish is recovered with zero duplicate posts"`: the schedule is forced into `publishing` **after** the platform already accepted the post, then `recoverInterruptedSchedules()` re-queues it, and the republish dedupes via the idempotency key → exactly 1 post, exactly 1 success in history.

Also verified live: with the worker running, a due-in-the-past schedule flipped to `published` on its own (`status=published attempts=1 first=success`), and a misconfigured real adapter retried 5× then `failed` — retry/backoff behavior visible.

## 7 · Publish history — each attempt recorded and visible with its result

```text
=== PROBE 4b — publish record links to the live message ===
history: status=success, providerMessageId=aa7cdfc6-463d-483b-b7a0-01204cd40bbe, url=/api/mock-outbox/aa7cdfc6-463d-483b-b7a0-01204cd40bbe
```

`GET /api/publish-history` returns every attempt with `status`, `provider_message_id`, `external_url`, `error`, and `created_at`. For Telegram the URL is the live message link `https://t.me/<chat>/<id>`.

## 8 · Secrets clean — tokens in `.env` only

- `.env` is in `.gitignore` (added before the first commit).
- `.env.example` ships with placeholder values (`TELEGRAM_BOT_TOKEN=` empty, `ADAPTERS` documented).
- No token is ever logged or committed. The Telegram adapter reads config from the environment only.

## 9 · Tests — the scary cases run deterministic and green

```text
npm test
ℹ tests 17
ℹ pass 17
ℹ fail 0
```

Covered deterministically: blocked variant (constraints), refused schedule (workflow), duplicate publish (idempotency), crash recovery (crash), adapter swap (adapter-swap), plus ingest (markdown + URL) and edit re-validation.