import express from "express";
import path from "node:path";
import {
  insertPost,
  getPost,
  listPosts,
  insertVariant,
  getVariant,
  listVariants,
  setVariantStatus,
  updateVariantContent,
  insertSchedule,
  getSchedule,
  listSchedules,
  listAttempts,
  listOutbox,
  uuid,
} from "./db.js";
import { generateVariantsForPlatforms } from "./generators.js";
import { validateVariant, getProfile, CONSTRAINT_PROFILES } from "./constraints.js";
import { publishSchedule } from "./publisher.js";

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function badRequest(res, message) {
  return res.status(400).json({ error: message });
}

async function ingestFromUrl(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "social-media-studio/1.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`failed to fetch URL (HTTP ${res.status})`);
  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? titleMatch[1].replace(/<[^>]+>/g, "").trim().slice(0, 200)
    : "Untitled";
  const bodyMatch = html.match(/<article[\s\S]*?<\/article>/i) || html.match(/<body[\s\S]*?<\/body>/i);
  let body = bodyMatch ? bodyMatch[0] : html;
  body = body
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!body) body = `[Content fetched from ${url}]`;
  return { title, body };
}

export function createApp(db, cfg) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.use(express.static(path.join(cfg.root, "public")));

  app.get("/health", (req, res) => res.json({ ok: true }));

  app.get("/api/platforms", (req, res) => {
    res.json({
      platforms: cfg.platforms,
      adapters: cfg.adapters,
      profiles: CONSTRAINT_PROFILES,
    });
  });

  // --- Ingestion ---
  app.post(
    "/api/posts",
    asyncHandler(async (req, res) => {
      const { url, markdown, title } = req.body || {};
      let content;
      if (url) {
        content = await ingestFromUrl(url);
      } else if (markdown) {
        const text = String(markdown).trim();
        content = { title: title || "Untitled post", body: text };
      } else {
        return badRequest(res, "provide either url or markdown");
      }
      if (!content.body) return badRequest(res, "post body is empty");
      const post = insertPost(db, {
        id: uuid(),
        title: content.title,
        body: content.body,
        source_url: url || null,
      });
      res.status(201).json({ post });
    })
  );

  app.get("/api/posts", (req, res) => res.json({ posts: listPosts(db) }));

  app.get("/api/posts/:id", (req, res) => {
    const post = getPost(db, req.params.id);
    if (!post) return res.status(404).json({ error: "post not found" });
    res.json({ post });
  });

  // --- Variant generation ---
  app.post(
    "/api/posts/:id/variants",
    asyncHandler(async (req, res) => {
      const post = getPost(db, req.params.id);
      if (!post) return res.status(404).json({ error: "post not found" });
      const generated = generateVariantsForPlatforms(post, cfg.platforms);
      const variants = [];
      for (const g of generated) {
        const existing = listVariants(db, post.id).find((v) => v.platform === g.platform);
        if (existing) {
          variants.push(existing);
          continue;
        }
        const v = insertVariant(db, {
          id: uuid(),
          post_id: post.id,
          platform: g.platform,
          content: g.content,
        });
        variants.push(v);
      }
      res.status(201).json({ variants });
    })
  );

  app.get("/api/variants", (req, res) => {
    const { post_id } = req.query;
    res.json({ variants: listVariants(db, post_id) });
  });

  app.get("/api/variants/:id", (req, res) => {
    const variant = getVariant(db, req.params.id);
    if (!variant) return res.status(404).json({ error: "variant not found" });
    res.json({ variant });
  });

  // --- Review workflow: edit / approve / reject ---
  app.patch(
    "/api/variants/:id",
    asyncHandler(async (req, res) => {
      const variant = getVariant(db, req.params.id);
      if (!variant) return res.status(404).json({ error: "variant not found" });
      if (variant.status === "published")
        return badRequest(res, "a published variant cannot be edited");
      const { content } = req.body || {};
      if (typeof content !== "string") return badRequest(res, "content is required");
      const check = validateVariant(variant.platform, content);
      if (!check.ok) return badRequest(res, `validation failed: ${check.errors.join("; ")}`);
      const updated = updateVariantContent(db, variant.id, content);
      if (updated.status === "approved" || updated.status === "rejected") {
        setVariantStatus(db, variant.id, "draft", "edited back to draft");
      }
      res.json({ variant: getVariant(db, variant.id) });
    })
  );

  app.post("/api/variants/:id/approve", (req, res) => {
    const variant = getVariant(db, req.params.id);
    if (!variant) return res.status(404).json({ error: "variant not found" });
    // A published variant may be re-approved to schedule another slot.
    const updated = setVariantStatus(db, variant.id, "approved");
    res.json({ variant: updated });
  });

  app.post("/api/variants/:id/reject", (req, res) => {
    const variant = getVariant(db, req.params.id);
    if (!variant) return res.status(404).json({ error: "variant not found" });
    const updated = setVariantStatus(db, variant.id, "rejected");
    res.json({ variant: updated });
  });

  // --- Scheduling ---
  app.post(
    "/api/variants/:id/schedule",
    asyncHandler(async (req, res) => {
      const variant = getVariant(db, req.params.id);
      if (!variant) return res.status(404).json({ error: "variant not found" });
      if (variant.status !== "approved") {
        return res.status(422).json({
          error: `variant is not approved (status: ${variant.status}). Only approved variants can be scheduled.`,
        });
      }
      const { scheduled_at } = req.body || {};
      const at = new Date(scheduled_at ?? Date.now()).getTime();
      if (!Number.isFinite(at)) return badRequest(res, "scheduled_at must be a date");
      const schedule = insertSchedule(db, {
        id: uuid(),
        variant_id: variant.id,
        scheduled_at: at,
        idempotency_key: `${variant.id}::${at}`,
      });
      res.status(201).json({ schedule });
    })
  );

  app.get("/api/schedules", (req, res) => res.json({ schedules: listSchedules(db) }));

  app.get("/api/schedules/:id", (req, res) => {
    const schedule = getSchedule(db, req.params.id);
    if (!schedule) return res.status(404).json({ error: "schedule not found" });
    const attempts = listAttempts(db, { scheduleId: schedule.id });
    res.json({ schedule, attempts });
  });

  app.post(
    "/api/schedules/:id/publish",
    asyncHandler(async (req, res) => {
      const schedule = getSchedule(db, req.params.id);
      if (!schedule) return res.status(404).json({ error: "schedule not found" });
      const result = await publishSchedule(db, schedule.id, cfg);
      res.json({ result });
    })
  );

  // --- History ---
  app.get("/api/publish-history", (req, res) => {
    const { schedule_id, variant_id } = req.query;
    res.json({ attempts: listAttempts(db, { scheduleId: schedule_id, variantId: variant_id }) });
  });

  // --- Mock outbox (what the mock adapters WOULD have posted) ---
  app.get("/api/mock-outbox", (req, res) => res.json({ posts: listOutbox(db) }));

  app.get("/api/mock-outbox/:id", (req, res) => {
    const post = listOutbox(db).find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "outbox post not found" });
    res.json({ post });
  });

  app.post("/api/worker/pulse", (req, res) => {
    res.json({ ok: true, message: "worker is a background loop; run the scheduler on the server" });
  });

  // 404 + error handler
  app.use((req, res) => res.status(404).json({ error: "not found" }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === "entity.parse.failed") {
      return res.status(400).json({ error: "invalid JSON body" });
    }
    console.error("[error]", err);
    const status = err?.status || err?.statusCode || 500;
    if (status >= 500) return res.status(500).json({ error: "internal server error" });
    res.status(status).json({ error: err.message });
  });

  return app;
}