import { loadConfig, ensureDataDir } from "./config.js";
import { openDb, insertPost, insertVariant, insertSchedule, uuid } from "./db.js";
import { generateVariantsForPlatforms } from "./generators.js";
import { validateVariant } from "./constraints.js";

const cfg = loadConfig();
ensureDataDir(cfg);
const db = openDb(cfg.dbPath);

const markdown = `# How our team ships software without meetings

We spent a year running a fully async engineering team. No standups, no planning
sessions, no status meetings at all. Everything is written down. In this post we
walk through the three rules that made it work.

The first rule is that the only source of truth is the written artifact. If it is
not written down, it does not exist. The second rule is that every decision gets
a written owner and a date. The third rule is that feedback happens in pull
requests, not in calls. Together these rules removed the biggest source of waste
in our week: context switching.

Since we shipped this system we cut meeting time by 90% and kept our release
cadence identical. If your team is tired of meetings, this post gives you a
playbook you can start on Monday.`;

const post = insertPost(db, {
  id: uuid(),
  title: "How our team ships software without meetings",
  body: markdown,
  source_url: null,
});

const variants = [];
for (const g of generateVariantsForPlatforms(post, cfg.platforms)) {
  const check = validateVariant(g.platform, g.content);
  if (!check.ok) throw new Error(`generated variant failed validation: ${check.errors.join("; ")}`);
  const v = insertVariant(db, {
    id: uuid(),
    post_id: post.id,
    platform: g.platform,
    content: g.content,
  });
  variants.push(v);
  console.log(`[seed] variant ${v.platform} (${v.id}): ${v.content.length} chars`);
}

for (const v of variants) {
  db.prepare("UPDATE variants SET status = 'approved' WHERE id = ?").run(v.id);
}

const at = Date.now() + 60_000;
for (const v of variants) {
  insertSchedule(db, {
    id: uuid(),
    variant_id: v.id,
    scheduled_at: at,
    idempotency_key: `${v.id}::${at}`,
  });
}

console.log(`[seed] post ${post.id}`);
console.log(`[seed] ${variants.length} approved variants scheduled at ${new Date(at).toISOString()}`);
console.log(`[seed] done. Start the server and publish with POST /api/schedules/:id/publish`);