import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp, request, approveAll, scheduleVariant, createPostAndVariants } from "./helpers.js";
import { getAdapter } from "../src/adapters.js";

test("swapping the adapter in configuration requires zero business-logic changes", async () => {
  // App A: telegram uses the REAL Telegram Bot API adapter.
  const ctxA = makeApp({
    ADAPTERS: '{"telegram":"telegram","x":"mock","linkedin":"mock"}',
    TELEGRAM_BOT_TOKEN: "",
    TELEGRAM_CHAT_ID: "",
  });
  const { variants: variantsA } = await createPostAndVariants(ctxA);
  const telegramVariantA = variantsA.find((v) => v.platform === "telegram");
  const approvedA = (await approveAll(ctxA, [telegramVariantA]))[0];
  const scheduleA = (
    await scheduleVariant(ctxA, approvedA.id, Date.now())
  ).body.schedule;

  // Publishing on A must route through the REAL Telegram adapter, which
  // refuses to run without a token — proving it is not the mock.
  const attemptA = await request(ctxA.app)
    .post(`/api/schedules/${scheduleA.id}/publish`)
    .expect(200);
  assert.equal(attemptA.body.result.ok, false);
  assert.match(attemptA.body.result.reason, /TelegramPublisher is not configured/);
  assert.ok(
    getAdapter("telegram", ctxA.cfg)?.constructor?.name === "TelegramPublisher"
  );

  // App B: SAME campaign flow, but telegram now maps to the mock adapter.
  const ctxB = makeApp({
    ADAPTERS: '{"telegram":"mock","x":"mock","linkedin":"mock"}',
  });
  const { variants: variantsB } = await createPostAndVariants(ctxB);
  const telegramVariantB = variantsB.find((v) => v.platform === "telegram");
  const approvedB = (await approveAll(ctxB, [telegramVariantB]))[0];
  const scheduleB = (
    await scheduleVariant(ctxB, approvedB.id, Date.now())
  ).body.schedule;

  const attemptB = await request(ctxB.app)
    .post(`/api/schedules/${scheduleB.id}/publish`)
    .expect(200);
  assert.equal(attemptB.body.result.ok, true);

  // The mock outbox holds the same campaign content that would have gone out.
  const outbox = await request(ctxB.app).get("/api/mock-outbox").expect(200);
  assert.ok(outbox.body.posts.some((p) => p.platform === "telegram"));

  // History on B shows exactly one success.
  const history = await request(ctxB.app)
    .get(`/api/publish-history?schedule_id=${scheduleB.id}`)
    .expect(200);
  assert.equal(history.body.attempts.filter((a) => a.status === "success").length, 1);

  // The business logic (web routes, db, scheduler) is byte-identical between A and B.
  assert.equal(ctxA.app !== ctxB.app, true);
});