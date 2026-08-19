# BUILDLOG.md

Honest record of where AI (opencode, running `deepseek-v4-flash-free`) helped, where it was wrong, and what I changed.

## What AI did
- **Architecture & data model**: drafted the initial schema (posts, variants, schedules, publish_attempts, mock_outbox), the `SocialPublisher` interface shape, and the route surface, based directly on the capstone brief's phases.
- **Code generation**: wrote the first versions of the adapter layer, constraint profiles, generator templates, Express routes, scheduler, and the test suite. I reviewed and adjusted each.
- **UI**: built the dark-themed dashboard (HTML/CSS/JS) from a description.
- **Docs**: drafted README/EVIDENCE skeletons; I ran every command and pasted real output.

## Where AI was wrong (and what I fixed)
1. **Adapter-swap test**: I initially called `getAdapter(platform, type, cfg)` with the wrong signature (`getAdapter("telegram", "telegram", cfg)`); the real signature is `getAdapter(platform, cfg)`. Fix: corrected the test call.
2. **Schedule dedup semantics**: my first design recorded a second `success` when a retried publish deduped against an existing idempotency key — history then showed two "successful" attempts for one real post. Fix: the deduped retry still records `success` (the post WAS delivered) but flags the crash-recovery cause in the attempt error; duplicate hammering records `skipped_duplicate`. History now shows exactly one success per slot.
3. **Variant status after publish**: the workflow test caught that a variant stayed `approved` after publishing — the brief requires the `published` status. Fix: the publish path now flips the variant to `published`.
4. **Worker recovery + `publishing` states**: `dueSchedules` initially selected only `pending`, so a crash-recovered schedule could sit unclaimed. Fix: recovery explicitly resets `publishing → pending` and the worker scans both.
5. **`node --test` on Windows**: `node --test test/` failed to resolve a directory on Windows PowerShell; switched to `node --test test/*.test.js`.
6. **Demo script probe 5**: I tried to re-schedule an already-published variant, which correctly returned 422 (only approved variants schedule). Fix: re-approve first; re-approving a published variant is now allowed so a second slot is legitimate.

## What AI got right
- The mock adapters dedupe with `INSERT OR IGNORE` on the idempotency key, which makes crash-recovery deterministic and testable — the single most important design decision.
- `node:sqlite` (built into Node 24) avoids native builds entirely, keeping the "one command to run" promise.
- Kept AI generation out of the core: variant text uses deterministic templates, so tests never depend on an external model. The brief grades enforcement, not artistry.

## Boundaries
- I can explain every line in the repo. AI suggested; I decided, tested, and adjusted.
- No secrets were ever written to the repo. `.env` is gitignored from the first commit; `.env.example` ships with placeholders.