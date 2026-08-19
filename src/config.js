import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function envBool(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  return v.toLowerCase() === "true";
}

function envInt(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  const rawAdapters = env.ADAPTERS || '{"telegram":"telegram","x":"mock","linkedin":"mock"}';
  let adapters;
  try {
    adapters = JSON.parse(rawAdapters);
  } catch {
    adapters = { telegram: "telegram", x: "mock", linkedin: "mock" };
  }
  const platforms = (env.PLATFORMS || "telegram,x,linkedin")
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);

  return {
    root: ROOT,
    port: envInt("PORT", 3000),
    dbPath: path.isAbsolute(env.DB_PATH || "") || !env.DB_PATH
      ? path.resolve(ROOT, env.DB_PATH || "data/social-studio.db")
      : env.DB_PATH,
    platforms,
    adapters,
    telegramBotToken: env.TELEGRAM_BOT_TOKEN || "",
    telegramChatId: env.TELEGRAM_CHAT_ID || "",
    schedulerIntervalMs: envInt("SCHEDULER_INTERVAL_MS", 2000),
    maxPublishAttempts: envInt("MAX_PUBLISH_ATTEMPTS", 5),
    geminiApiKey: env.GEMINI_API_KEY || "",
    enableScheduler: envBool("ENABLE_SCHEDULER", true),
  };
}

export function ensureDataDir(cfg) {
  fs.mkdirSync(path.dirname(cfg.dbPath), { recursive: true });
}
