import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp, request, approveAll, scheduleVariant, createPostAndVariants } from "./helpers.js";
import { recoverInterruptedSchedules, publishSchedule } from "../src/publisher.js";
import { getSchedule, insertOutbox, uuid, nowIso } from "../src/db.js";

test("a worker crash mid-publish is recovered with zero duplicate posts", async () => {
  const ctx = makeApp();
  const { variants } = await createPostAndVariants(ctx);
  const approved = await approveAll(ctx, variants);
  const scheduleRes = await scheduleVariant(ctx, approved[0].id, Date.now() - 1000);
  const scheduleId = scheduleRes.body.schedule.id;
  const key = scheduleRes.body.schedule.idempotency_key;

  // Simulate the worker crashing after the platform accepted the post but
  // before the DB commit: the schedule is stuck in 'publishing' AND the mock
  // outbox already holds the post for that idempotency key.
  ctx.db.prepare("UPDATE schedules SET status = 'publishing' WHERE id = ?").run(scheduleId);
  insertOutbox(ctx.db, { id: uuid(), platform: "x", content: "posted before crash", idempotency_key: key });

  // Restart the worker: stuck schedules are re-queued.
  const recovered = recoverInterruptedSchedules(ctx.db);
  assert.equal(recovered, 1);
  assert.equal(getSchedule(ctx.db, scheduleId).status, "pending");

  // The worker republishes. The mock adapter dedupes on the idempotency key,
  // so the platform still holds exactly one post.
  const result = await publishSchedule(ctx.db, scheduleId, ctx.cfg);
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true, "deduplicated: not posted a second time");

  const outbox = await request(ctx.app).get("/api/mock-outbox").expect(200);
  const forKey = outbox.body.posts.filter((p) => p.idempotency_key === key);
  assert.equal(forKey.length, 1, "exactly one post reached the platform");

  const history = await request(ctx.app)
    .get(`/api/publish-history?schedule_id=${scheduleId}`)
    .expect(200);
  const successes = history.body.attempts.filter((a) => a.status === "success");
  assert.equal(successes.length, 1, "history shows exactly one successful publish");
});

test("a mid-batch crash before the platform accepts is safely retried once", async () => {
  const ctx = makeApp();
  const { variants } = await createPostAndVariants(ctx);
  const approved = await approveAll(ctx, variants);
  const scheduleRes = await scheduleVariant(ctx, approved[1].id, Date.now() - 1000);
  const scheduleId = scheduleRes.body.schedule.id;

  // Crash before the adapter call: stuck in 'publishing', nothing in outbox.
  ctx.db.prepare("UPDATE schedules SET status = 'publishing' WHERE id = ?").run(scheduleId);
  recoverInterruptedSchedules(ctx.db);

  const result = await publishSchedule(ctx.db, scheduleId, ctx.cfg);
  assert.equal(result.ok, true);
  assert.equal(result.skipped, false);

  const history = await request(ctx.app)
    .get(`/api/publish-history?schedule_id=${scheduleId}`)
    .expect(200);
  assert.equal(history.body.attempts.filter((a) => a.status === "success").length, 1);
});