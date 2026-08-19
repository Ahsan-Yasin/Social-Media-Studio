import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp, request, approveAll, scheduleVariant, createPostAndVariants } from "./helpers.js";

test("an unapproved variant cannot be scheduled (clean 4xx)", async () => {
  const ctx = makeApp();
  const { postId, variants } = await createPostAndVariants(ctx);
  const v = variants[0];
  const res = await scheduleVariant(ctx, v.id, new Date(Date.now() + 60_000).toISOString());
  assert.equal(res.status, 422);
  assert.match(res.body.error, /not approved/);
  assert.ok(v.status === "draft" || v.status === "rejected");
});

test("a rejected variant cannot be scheduled", async () => {
  const ctx = makeApp();
  const { variants } = await createPostAndVariants(ctx);
  const v = variants[0];
  await request(ctx.app).post(`/api/variants/${v.id}/reject`).expect(200);
  const res = await scheduleVariant(ctx, v.id, new Date(Date.now() + 60_000).toISOString());
  assert.equal(res.status, 422);
});

test("an approved variant schedules, then publishes through the mock adapter", async () => {
  const ctx = makeApp();
  const { postId, variants } = await createPostAndVariants(ctx);
  const approved = await approveAll(ctx, variants);

  const scheduleRes = await scheduleVariant(
    ctx,
    approved[0].id,
    new Date(Date.now() + 60_000).toISOString()
  );
  assert.equal(scheduleRes.status, 201);
  const schedule = scheduleRes.body.schedule;
  assert.equal(schedule.status, "pending");

  const publish = await request(ctx.app)
    .post(`/api/schedules/${schedule.id}/publish`)
    .expect(200);
  assert.equal(publish.body.result.ok, true);

  const history = await request(ctx.app)
    .get(`/api/publish-history?schedule_id=${schedule.id}`)
    .expect(200);
  assert.equal(history.body.attempts.length, 1);
  assert.equal(history.body.attempts[0].status, "success");

  const sched = await request(ctx.app).get(`/api/schedules/${schedule.id}`).expect(200);
  assert.equal(sched.body.schedule.status, "published");
  const variant = await request(ctx.app).get(`/api/variants/${approved[0].id}`).expect(200);
  assert.equal(variant.body.variant.status, "published");
});

test("editing a variant re-validates constraints", async () => {
  const ctx = makeApp();
  const { variants } = await createPostAndVariants(ctx);
  const v = variants.find((x) => x.platform === "x");
  const bad = await request(ctx.app)
    .patch(`/api/variants/${v.id}`)
    .send({ content: "x".repeat(500) })
    .expect(400);
  assert.match(bad.body.error, /validation failed/);

  const ok = await request(ctx.app)
    .patch(`/api/variants/${v.id}`)
    .send({ content: "A short, punchy update. #buildinpublic" })
    .expect(200);
  assert.equal(ok.body.variant.content, "A short, punchy update. #buildinpublic");
});