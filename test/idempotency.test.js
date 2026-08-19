import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp, request, approveAll, scheduleVariant, createPostAndVariants } from "./helpers.js";

test("hammering publish repeatedly produces exactly one post", async () => {
  const ctx = makeApp();
  const { variants } = await createPostAndVariants(ctx);
  const approved = await approveAll(ctx, variants);
  const scheduleRes = await scheduleVariant(
    ctx,
    approved[0].id,
    new Date(Date.now() + 60_000).toISOString()
  );
  const scheduleId = scheduleRes.body.schedule.id;

  const results = [];
  for (let i = 0; i < 5; i++) {
    const res = await request(ctx.app).post(`/api/schedules/${scheduleId}/publish`).expect(200);
    results.push(res.body.result);
  }

  const successes = results.filter((r) => r.ok && !r.skipped);
  const skips = results.filter((r) => r.skipped);
  assert.equal(successes.length, 1, "exactly one real publish");
  assert.equal(skips.length, 4, "the rest are ignored as duplicates");

  const outbox = await request(ctx.app).get("/api/mock-outbox").expect(200);
  const forThisVariant = outbox.body.posts.filter(
    (p) => p.idempotency_key === `${approved[0].id}::${scheduleRes.body.schedule.scheduled_at}`
  );
  assert.equal(forThisVariant.length, 1, "one mock post in the outbox");

  const history = await request(ctx.app)
    .get(`/api/publish-history?schedule_id=${scheduleId}`)
    .expect(200);
  const successesInHistory = history.body.attempts.filter((a) => a.status === "success");
  const skippedInHistory = history.body.attempts.filter((a) => a.status === "skipped_duplicate");
  assert.equal(successesInHistory.length, 1);
  assert.equal(skippedInHistory.length, 4);
});

test("publishing the same schedule across two separate worker ticks stays idempotent", async () => {
  const ctx = makeApp();
  const { variants } = await createPostAndVariants(ctx);
  const approved = await approveAll(ctx, variants);
  const scheduleRes = await scheduleVariant(ctx, approved[1].id, Date.now());
  const scheduleId = scheduleRes.body.schedule.id;

  await request(ctx.app).post(`/api/schedules/${scheduleId}/publish`).expect(200);
  await request(ctx.app).post(`/api/schedules/${scheduleId}/publish`).expect(200);

  const outbox = await request(ctx.app).get("/api/mock-outbox").expect(200);
  assert.equal(outbox.body.posts.filter((p) => p.idempotency_key === scheduleRes.body.schedule.idempotency_key).length, 1);
});