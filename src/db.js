import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";

export const uuid = () => crypto.randomUUID();

export const nowIso = () => new Date().toISOString();

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  migrate(db);
  return db;
}

export function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      source_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS variants (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft','approved','rejected','published')),
      reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (post_id, platform)
    );

    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      variant_id TEXT NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
      scheduled_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','publishing','published','failed')),
      idempotency_key TEXT NOT NULL UNIQUE,
      attempts INTEGER NOT NULL DEFAULT 0,
      published_at TEXT,
      error TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_schedules_due ON schedules(status, scheduled_at);

    CREATE TABLE IF NOT EXISTS publish_attempts (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      status TEXT NOT NULL
        CHECK (status IN ('attempted','success','skipped_duplicate','failed')),
      provider_message_id TEXT,
      external_url TEXT,
      error TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_variant ON publish_attempts(variant_id);

    CREATE TABLE IF NOT EXISTS mock_outbox (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      content TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
  `);
}

export function insertPost(db, { id, title, body, source_url }) {
  db.prepare(
    "INSERT INTO posts (id, title, body, source_url, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(id, title, body, source_url, nowIso());
  return getPost(db, id);
}

export function getPost(db, id) {
  return db.prepare("SELECT * FROM posts WHERE id = ?").get(id);
}

export function listPosts(db) {
  return db.prepare("SELECT * FROM posts ORDER BY created_at DESC").all();
}

export function getVariant(db, id) {
  return db.prepare("SELECT * FROM variants WHERE id = ?").get(id);
}

export function getVariantByPostPlatform(db, postId, platform) {
  return db
    .prepare("SELECT * FROM variants WHERE post_id = ? AND platform = ?")
    .get(postId, platform);
}

export function listVariants(db, postId) {
  const rows = postId
    ? db
        .prepare("SELECT * FROM variants WHERE post_id = ? ORDER BY created_at")
        .all(postId)
    : db.prepare("SELECT * FROM variants ORDER BY created_at DESC").all();
  return rows;
}

export function insertVariant(db, { id, post_id, platform, content, status = "draft" }) {
  const ts = nowIso();
  db.prepare(
    "INSERT OR IGNORE INTO variants (id, post_id, platform, content, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(id, post_id, platform, content, status, ts, ts);
  return getVariant(db, id);
}

export function updateVariantContent(db, id, content) {
  db.prepare("UPDATE variants SET content = ?, updated_at = ? WHERE id = ?").run(
    content,
    nowIso(),
    id
  );
  return getVariant(db, id);
}

export function setVariantStatus(db, id, status, reason = null) {
  db.prepare(
    "UPDATE variants SET status = ?, reason = ?, updated_at = ? WHERE id = ?"
  ).run(status, reason, nowIso(), id);
  return getVariant(db, id);
}

export function insertSchedule(db, { id, variant_id, scheduled_at, idempotency_key }) {
  try {
    db.prepare(
      "INSERT INTO schedules (id, variant_id, scheduled_at, status, idempotency_key, created_at) VALUES (?, ?, ?, 'pending', ?, ?)"
    ).run(id, variant_id, scheduled_at, idempotency_key, nowIso());
  } catch (err) {
    if (String(err?.message).includes("UNIQUE")) {
      const existing = db
        .prepare("SELECT * FROM schedules WHERE idempotency_key = ?")
        .get(idempotency_key);
      if (existing) return existing;
    }
    throw err;
  }
  return getSchedule(db, id);
}

export function getSchedule(db, id) {
  return db.prepare("SELECT * FROM schedules WHERE id = ?").get(id);
}

export function getScheduleByVariant(db, variantId) {
  return db.prepare("SELECT * FROM schedules WHERE variant_id = ?").all(variantId);
}

export function listSchedules(db) {
  return db
    .prepare(
      "SELECT s.*, v.post_id, v.platform, v.content AS variant_content FROM schedules s JOIN variants v ON v.id = s.variant_id ORDER BY s.scheduled_at"
    )
    .all();
}

export function dueSchedules(db, now = Date.now()) {
  return db
    .prepare(
      "SELECT s.*, v.platform, v.content FROM schedules s JOIN variants v ON v.id = s.variant_id WHERE s.status IN ('pending','publishing') AND s.scheduled_at <= ? ORDER BY s.scheduled_at"
    )
    .all(now);
}

export function claimSchedule(db, id) {
  db.prepare("UPDATE schedules SET status = 'publishing' WHERE id = ?").run(id);
  return getSchedule(db, id);
}

export function markSchedulePublished(db, id, publishedAt) {
  db.prepare(
    "UPDATE schedules SET status = 'published', published_at = ?, attempts = attempts + 1 WHERE id = ?"
  ).run(publishedAt, id);
}

export function markScheduleRetry(db, id, error, attempts) {
  db.prepare(
    "UPDATE schedules SET status = 'pending', error = ?, attempts = ? WHERE id = ?"
  ).run(error, attempts, id);
}

export function markScheduleFailed(db, id, error, attempts) {
  db.prepare(
    "UPDATE schedules SET status = 'failed', error = ?, attempts = ? WHERE id = ?"
  ).run(error, attempts, id);
}

export function insertAttempt(db, { schedule_id, variant_id, platform, idempotency_key, status, provider_message_id, external_url, error }) {
  db.prepare(
    `INSERT INTO publish_attempts
       (id, schedule_id, variant_id, platform, idempotency_key, status, provider_message_id, external_url, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    uuid(), schedule_id, variant_id, platform, idempotency_key, status,
    provider_message_id || null, external_url || null, error || null, nowIso()
  );
}

export function listAttempts(db, { scheduleId, variantId, limit = 100 } = {}) {
  let sql =
    "SELECT * FROM publish_attempts WHERE 1=1";
  const args = [];
  if (scheduleId) {
    sql += " AND schedule_id = ?";
    args.push(scheduleId);
  }
  if (variantId) {
    sql += " AND variant_id = ?";
    args.push(variantId);
  }
  sql += " ORDER BY created_at DESC LIMIT ?";
  args.push(limit);
  return db.prepare(sql).all(...args);
}

export function insertOutbox(db, { id, platform, content, idempotency_key }) {
  db.prepare(
    "INSERT OR IGNORE INTO mock_outbox (id, platform, content, idempotency_key, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(id, platform, content, idempotency_key, nowIso());
  return getOutboxByKey(db, idempotency_key);
}

export function getOutboxByKey(db, idempotencyKey) {
  return db.prepare("SELECT * FROM mock_outbox WHERE idempotency_key = ?").get(idempotencyKey);
}

export function listOutbox(db) {
  return db.prepare("SELECT * FROM mock_outbox ORDER BY created_at DESC").all();
}
