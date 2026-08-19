import { dueSchedules } from "./db.js";
import { publishSchedule, recoverInterruptedSchedules } from "./publisher.js";

export class Scheduler {
  constructor(db, cfg) {
    this.db = db;
    this.cfg = cfg;
    this.timer = null;
    this.stopped = false;
  }

  start() {
    recoverInterruptedSchedules(this.db);
    this.tick();
    this.timer = setInterval(() => this.tick(), this.cfg.schedulerIntervalMs);
    this.timer.unref?.();
    return this;
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.stopped) return;
    const due = dueSchedules(this.db);
    for (const schedule of due) {
      try {
        await publishSchedule(this.db, schedule.id, this.cfg);
      } catch (err) {
        console.error(`[scheduler] failed to publish schedule ${schedule.id}:`, err?.message || err);
      }
    }
  }
}