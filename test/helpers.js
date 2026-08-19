import { openDb, insertPost, insertVariant, insertSchedule, uuid } from "../src/db.js";
import { generateVariantsForPlatforms } from "../src/generators.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/web.js";
import request from "supertest";

export function makeApp(overrides = {}) {
  const db = openDb(":memory:");
  const cfg = loadConfig({
    PLATFORMS: "telegram,x,linkedin",
    ADAPTERS: '{"telegram":"mock","x":"mock","linkedin":"mock"}',
    SCHEDULER_INTERVAL_MS: "1000000",
    MAX_PUBLISH_ATTEMPTS: "3",
    ...overrides,
  });
  cfg.enableScheduler = false;
  const app = createApp(db, cfg);
  return { db, cfg, app };
}

export const sampleMarkdown = `# Async teams ship faster

A fully async engineering team removes meetings from the critical path.
Everything is written down. If it is not written down, it does not exist.
This post explains the three rules we used to cut meeting time by 90%.`;

export async function createPostAndVariants(ctx, { markdown = sampleMarkdown } = {}) {
  const res = await request(ctx.app)
    .post("/api/posts")
    .send({ markdown })
    .expect(201);
  const postId = res.body.post.id;
  const gen = await request(ctx.app).post(`/api/posts/${postId}/variants`).expect(201);
  return { postId, variants: gen.body.variants };
}

export async function approveAll(ctx, variants) {
  const out = [];
  for (const v of variants) {
    const res = await request(ctx.app).post(`/api/variants/${v.id}/approve`).expect(200);
    out.push(res.body.variant);
  }
  return out;
}

export async function scheduleVariant(ctx, variantId, when) {
  const res = await request(ctx.app)
    .post(`/api/variants/${variantId}/schedule`)
    .send({ scheduled_at: when });
  return res;
}

export { request, uuid, insertPost, insertVariant, insertSchedule, generateVariantsForPlatforms };