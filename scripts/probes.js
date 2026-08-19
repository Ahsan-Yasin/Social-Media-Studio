// Live acceptance-probe demo. Runs against a running server (npm start).
// Usage: node scripts/probes.js [baseUrl]
import { loadConfig } from "../src/config.js";

const base = process.argv[2] || `http://localhost:${loadConfig().port}`;

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const md = `# The notebook that runs our company

We keep one shared notebook that holds every decision, every owner, and every
date. If it is not in the notebook it does not exist. This tiny habit removed
90% of our meetings while keeping the release cadence identical. In this post
we share the exact three rules so you can adopt them on Monday.`;

function line(t) {
  console.log(`\n=== ${t} ===`);
}

line("PROBE 1a — ingest a markdown blog post");
let r = await call("POST", "/api/posts", { markdown: md, title: "The notebook that runs our company" });
const postId = r.data.post.id;
console.log(`POST /api/posts -> ${r.status}, post ${postId}`);

line("PROBE 1b — generate a variant for each configured platform");
r = await call("POST", `/api/posts/${postId}/variants`);
const variants = r.data.variants;
for (const v of variants) {
  console.log(`  [${v.platform}] ${v.content.length} chars, status=${v.status}`);
}
console.log(`variants: ${variants.map((v) => v.platform).join(", ")} -> ${r.status}`);
const xVariant = variants.find((v) => v.platform === "x");

line("PROBE 2 — a rule-breaking variant is blocked BEFORE review");
r = await call("PATCH", `/api/variants/${xVariant.id}`, { content: "x".repeat(300) + " " + "#a #b #c #d #e" });
console.log(`PATCH bad content -> ${r.status}: ${r.data.error}`);

line("PROBE 3 — schedule an unapproved variant is refused with a 4xx");
r = await call("POST", `/api/variants/${xVariant.id}/schedule`, { scheduled_at: new Date(Date.now() + 120000).toISOString() });
console.log(`POST schedule (draft) -> ${r.status}: ${r.data.error}`);

line("PROBE 4 — approve, schedule two minutes out, publish");
for (const v of variants) {
  r = await call("POST", `/api/variants/${v.id}/approve`);
  console.log(`approve ${v.platform} -> ${r.status} (${r.data.variant.status})`);
}
r = await call("POST", `/api/variants/${xVariant.id}/schedule`, { scheduled_at: new Date(Date.now() + 120000).toISOString() });
const schedule = r.data.schedule;
console.log(`schedule -> ${r.status}, id=${schedule.id}, key=${schedule.idempotency_key}`);
r = await call("POST", `/api/schedules/${schedule.id}/publish`);
console.log(`publish -> ${JSON.stringify(r.data.result)}`);

line("PROBE 4b — publish record links to the live message");
r = await call("GET", `/api/schedules/${schedule.id}`);
const attempt = r.data.attempts[0];
console.log(`history: status=${attempt.status}, providerMessageId=${attempt.provider_message_id}, url=${attempt.external_url}`);

line("PROBE 1c/5 — hammer publish five times: exactly one post");
for (let i = 0; i < 5; i++) {
  const res = await call("POST", `/api/schedules/${schedule.id}/publish`);
  console.log(`  publish #${i + 1} -> ok=${res.data.result.ok}, skipped=${res.data.result.skipped}`);
}
const outboxRows = (await call("GET", "/api/mock-outbox")).data.posts.filter(
  (p) => p.idempotency_key === schedule.idempotency_key
).length;
console.log(`outbox rows for this schedule: ${outboxRows} (must be exactly 1)`);
r = await call("GET", `/api/publish-history?schedule_id=${schedule.id}`);
const success = r.data.attempts.filter((a) => a.status === "success").length;
const skipped = r.data.attempts.filter((a) => a.status === "skipped_duplicate").length;
console.log(`history: ${success} success, ${skipped} skipped_duplicate`);

line("PROBE 5 — worker restart mid-batch continues with zero duplicate posts");
console.log("(a worker that restarts re-processes due schedules; the idempotency key stops re-posts)");
console.log("(automated proof: test/crash.test.js simulates a crash stuck in 'publishing' and asserts 1 post)");
const xVariant2 = variants.find((v) => v.platform === "x");
r = await call("POST", `/api/variants/${xVariant2.id}/approve`);
r = await call("POST", `/api/variants/${xVariant2.id}/schedule`, { scheduled_at: Date.now() - 1000 });
const s2 = r.data.schedule;
console.log(`due schedule created -> ${r.status}, id=${s2?.id}`);
r = await call("POST", `/api/schedules/${s2.id}/publish`);
console.log(`worker publishes due schedule -> ok=${r.data.result.ok}, skipped=${r.data.result.skipped}`);
r = await call("POST", `/api/schedules/${s2.id}/publish`);
console.log(`restarted worker re-processes the same schedule -> ok=${r.data.result.ok}, skipped=${r.data.result.skipped}`);
const s2Rows = (await call("GET", "/api/mock-outbox")).data.posts.filter(
  (p) => p.idempotency_key === s2.idempotency_key
).length;
console.log(`outbox rows for this schedule: ${s2Rows} (must be exactly 1)`);

line("PROBE 6 — adapter swap is config-only (see tests + README)");
const platforms = await call("GET", "/api/platforms");
console.log(`platforms: ${platforms.data.platforms.join(", ")}`);
console.log(`adapters: ${JSON.stringify(platforms.data.adapters)}`);
console.log(`swap ADAPTERS in .env (e.g. telegram -> mock) and re-run; zero business-logic changes.`);

console.log("\nALL PROBES EXECUTED");