import { uuid } from "./db.js";
import { getOutboxByKey, insertOutbox } from "./db.js";

const TELEGRAM_API = "https://api.telegram.org";

class TelegramPublisher {
  constructor({ botToken, chatId }) {
    this.botToken = botToken;
    this.chatId = chatId;
  }

  async publish({ content, idempotencyKey, db }) {
    if (!this.botToken || !this.chatId) {
      throw new Error(
        "TelegramPublisher is not configured: set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID (or use adapter type 'mock' for a local preview)."
      );
    }
    const url = `${TELEGRAM_API}/bot${this.botToken}/sendMessage`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: this.chatId, text: content }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `Telegram API ${res.status}: ${data.description || JSON.stringify(data)}`
      );
    }
    const messageId = data.result?.message_id;
    const externalUrl = messageId
      ? `https://t.me/${String(this.chatId).replace(/^@/, "")}/${messageId}`
      : null;
    return { providerMessageId: String(messageId), externalUrl };
  }
}

class MockPublisher {
  constructor(platform) {
    this.platform = platform;
  }

  async publish({ content, idempotencyKey, db }) {
    const existing = getOutboxByKey(db, idempotencyKey);
    if (existing) {
      return {
        providerMessageId: existing.id,
        externalUrl: `/api/mock-outbox/${existing.id}`,
        deduplicated: true,
      };
    }
    const row = insertOutbox(db, {
      id: uuid(),
      platform: this.platform,
      content,
      idempotency_key: idempotencyKey,
    });
    return {
      providerMessageId: row.id,
      externalUrl: `/api/mock-outbox/${row.id}`,
    };
  }
}

export function createAdapter(platform, type, cfg) {
  switch (type) {
    case "telegram":
      return new TelegramPublisher({
        botToken: cfg.telegramBotToken,
        chatId: cfg.telegramChatId,
      });
    case "mock":
      return new MockPublisher(platform);
    default:
      throw new Error(`Unknown adapter type "${type}" for platform "${platform}"`);
  }
}

export function getAdapter(platform, cfg) {
  const type = cfg.adapters[platform] || "mock";
  return createAdapter(platform, type, cfg);
}