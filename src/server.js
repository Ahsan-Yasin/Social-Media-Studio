import { loadConfig, ensureDataDir } from "./config.js";
import { openDb } from "./db.js";
import { createApp } from "./web.js";
import { Scheduler } from "./scheduler.js";

const cfg = loadConfig();
ensureDataDir(cfg);
const db = openDb(cfg.dbPath);

const app = createApp(db, cfg);
const server = app.listen(cfg.port, () => {
  console.log(`[server] Social Media Studio listening on http://localhost:${cfg.port}`);
  console.log(`[server] platforms: ${cfg.platforms.join(", ")}`);
});

let scheduler = null;
if (cfg.enableScheduler) {
  scheduler = new Scheduler(db, cfg);
  scheduler.start();
  console.log(`[scheduler] worker started (interval ${cfg.schedulerIntervalMs}ms)`);
}

function shutdown() {
  scheduler?.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);