import {
  getSchedule,
  getVariant,
  setVariantStatus,
  claimSchedule,
  markSchedulePublished,
  markScheduleRetry,
  markScheduleFailed,
  insertAttempt,
} from "./db.js";
import { getAdapter } from "./adapters.js";

const inFlight = new Set();

export function isInFlight(scheduleId) {
  return inFlight.has(scheduleId);
}

export async function publishSchedule(db, scheduleId, cfg, { force = false } = {}) {
  const schedule = getSchedule(db, scheduleId);
  if (!schedule) return { ok: false, skipped: false, reason: "schedule not found" };

  if (schedule.status === "published" && !force) {
    insertAttempt(db, {
      schedule_id: scheduleId,
      variant_id: schedule.variant_id,
      platform: getVariant(db, schedule.variant_id)?.platform || "unknown",
      idempotency_key: schedule.idempotency_key,
      status: "skipped_duplicate",
      error: "already published; duplicate attempt ignored",
    });
    return { ok: true, skipped: true, reason: "already published" };
  }
  if (inFlight.has(scheduleId)) {
    return { ok: false, skipped: false, reason: "publish already in flight" };
  }
  inFlight.add(scheduleId);

  try {
    const variant = getVariant(db, schedule.variant_id);
    if (!variant) {
      markScheduleFailed(db, scheduleId, "variant not found", schedule.attempts + 1);
      insertAttempt(db, {
        schedule_id: scheduleId,
        variant_id: schedule.variant_id,
        platform: "unknown",
        idempotency_key: schedule.idempotency_key,
        status: "failed",
        error: "variant not found",
      });
      return { ok: false, skipped: false, reason: "variant not found" };
    }
    if (variant.status !== "approved") {
      markScheduleFailed(db, scheduleId, "variant is not approved", schedule.attempts + 1);
      insertAttempt(db, {
        schedule_id: scheduleId,
        variant_id: schedule.variant_id,
        platform: variant.platform,
        idempotency_key: schedule.idempotency_key,
        status: "failed",
        error: "variant is not approved",
      });
      return { ok: false, skipped: false, reason: "variant not approved" };
    }

    if (schedule.status !== "publishing") {
      claimSchedule(db, scheduleId);
    }

    const adapter = getAdapter(variant.platform, cfg);
    const result = await adapter.publish({
      content: variant.content,
      idempotencyKey: schedule.idempotency_key,
      db,
    });

    markSchedulePublished(db, scheduleId, new Date().toISOString());
    setVariantStatus(db, variant.id, "published");
    if (result.deduplicated) {
      insertAttempt(db, {
        schedule_id: scheduleId,
        variant_id: variant.id,
        platform: variant.platform,
        idempotency_key: schedule.idempotency_key,
        status: "success",
        provider_message_id: result.providerMessageId,
        external_url: result.externalUrl,
        error: "recovered after crash: platform already held this idempotency key",
      });
    } else {
      insertAttempt(db, {
        schedule_id: scheduleId,
        variant_id: variant.id,
        platform: variant.platform,
        idempotency_key: schedule.idempotency_key,
        status: "success",
        provider_message_id: result.providerMessageId,
        external_url: result.externalUrl,
        error: null,
      });
    }
    return { ok: true, skipped: !!result.deduplicated, providerMessageId: result.providerMessageId, externalUrl: result.externalUrl };
  } catch (err) {
    const attempts = schedule.attempts + 1;
    const message = err?.message || String(err);
    const platform = getVariant(db, schedule.variant_id)?.platform || "unknown";
    insertAttempt(db, {
      schedule_id: scheduleId,
      variant_id: schedule.variant_id,
      platform,
      idempotency_key: schedule.idempotency_key,
      status: "failed",
      error: message,
    });
    if (attempts >= cfg.maxPublishAttempts) {
      markScheduleFailed(db, scheduleId, message, attempts);
    } else {
      markScheduleRetry(db, scheduleId, message, attempts);
    }
    return { ok: false, skipped: false, reason: message };
  } finally {
    inFlight.delete(scheduleId);
  }
}

export function recoverInterruptedSchedules(db) {
  // A worker crash mid-publish leaves schedules stuck in 'publishing'.
  // Reset them to 'pending' so the worker retries. The idempotency key
  // guarantees the retry does not create a second post.
  const stuck = db
    .prepare("SELECT id FROM schedules WHERE status = 'publishing'")
    .all();
  for (const row of stuck) {
    db.prepare("UPDATE schedules SET status = 'pending', error = 'recovered after worker restart' WHERE id = ?").run(row.id);
  }
  return stuck.length;
}