const state = {
  posts: [],
  activePostId: null,
  variants: [],
  schedules: [],
  history: [],
  outbox: [],
  platforms: { platforms: [], adapters: {}, profiles: {} },
  busy: false,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const PLATFORM_META = {
  telegram: { icon: "✈", label: "Telegram" },
  x: { icon: "𝕏", label: "X" },
  linkedin: { icon: "💼", label: "LinkedIn" },
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function toast(msg, kind = "info") {
  const el = $("#toast");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  setTimeout(() => el.classList.add("hidden"), 3200);
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function timeAgo(iso) {
  if (!iso) return "";
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function fmtDate(ts) {
  const d = new Date(typeof ts === "number" ? ts : ts);
  return isNaN(d) ? "—" : d.toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

/* ---------- data loading ---------- */

async function loadPlatforms() {
  try {
    state.platforms = await api("/api/platforms");
    renderPlatformPills();
  } catch {}
}

async function refresh() {
  const [posts, schedules, history, outbox] = await Promise.all([
    api("/api/posts").catch(() => ({ posts: [] })),
    api("/api/schedules").catch(() => ({ schedules: [] })),
    api("/api/publish-history").catch(() => ({ attempts: [] })),
    api("/api/mock-outbox").catch(() => ({ posts: [] })),
  ]);
  state.posts = posts.posts;
  state.schedules = schedules.schedules;
  state.history = history.attempts;
  state.outbox = outbox.posts;

  if (!state.activePostId && state.posts.length) state.activePostId = state.posts[0].id;
  if (state.activePostId) {
    const v = await api(`/api/variants?post_id=${state.activePostId}`).catch(() => ({ variants: [] }));
    state.variants = v.variants;
  } else {
    state.variants = [];
  }
  renderAll();
}

function renderAll() {
  renderPlatformPills();
  renderPosts();
  renderVariants();
  renderSchedules();
  renderHistory();
  renderOutbox();
}

/* ---------- topbar pills ---------- */

function renderPlatformPills() {
  const wrap = $("#platform-pills");
  const { platforms, adapters } = state.platforms;
  wrap.innerHTML = platforms
    .map((p) => {
      const type = adapters[p] || "mock";
      return `<span class="pill ${type === "telegram" ? "live" : ""}">
        <span class="dot"></span>${esc(p)} <span class="mono">(${type})</span></span>`;
    })
    .join("");
}

/* ---------- posts ---------- */

function renderPosts() {
  const list = $("#posts-list");
  const empty = $("#posts-empty");
  empty.style.display = state.posts.length ? "none" : "";
  list.innerHTML = state.posts
    .map((p) => {
      const variants = state.variants.filter((v) => v.post_id === p.id);
      return `<div class="post-item ${p.id === state.activePostId ? "active" : ""}" data-post="${esc(p.id)}">
        <div class="post-avatar">📄</div>
        <div class="post-meta">
          <div class="post-title">${esc(p.title)}</div>
          <div class="post-sub">${esc(p.source_url || "pasted markdown")} · ${timeAgo(p.created_at)}</div>
        </div>
        <span class="post-count">${variants.length || "—"}</span>
      </div>`;
    })
    .join("");
  $$(".post-item").forEach((el) =>
    el.addEventListener("click", () => {
      state.activePostId = el.dataset.post;
      renderAll();
    })
  );
}

/* ---------- variants ---------- */

function variantStats(v) {
  const profile = state.platforms.profiles[v.platform];
  if (!profile) return null;
  return {
    chars: v.content.length,
    max: profile.maxLength,
    hashtags: (v.content.match(/#[A-Za-z0-9_]+/g) || []).length,
    hashtagMax: profile.maxHashtags,
    tone: profile.tone,
  };
}

function renderVariants() {
  const grid = $("#variants-grid");
  const empty = $("#variants-empty");
  const label = $("#active-post-label");
  const post = state.posts.find((p) => p.id === state.activePostId);
  label.textContent = post ? `· ${post.title}` : "";
  empty.style.display = state.variants.length ? "none" : "";
  empty.querySelector("p").textContent = state.activePostId
    ? "No variants yet — hit “Ingest & generate variants” for this post."
    : "Select a post to see its platform variants.";

  grid.innerHTML = state.variants
    .map((v) => {
      const meta = PLATFORM_META[v.platform] || { icon: "🌐", label: v.platform };
      const st = variantStats(v);
      const pct = st ? Math.min(100, Math.round((st.chars / st.max) * 100)) : 0;
      const meterClass = !st ? "" : pct >= 95 ? "warn" : pct > 65 ? "" : "ok";
      const buttons = [];
      if (v.status !== "published") buttons.push(`<button class="btn btn-success btn-icon" data-approve="${v.id}">Approve</button>`);
      if (v.status !== "published") buttons.push(`<button class="btn btn-danger btn-icon" data-reject="${v.id}">Reject</button>`);
      buttons.push(`<button class="btn btn-cy btn-icon" data-edit="${v.id}">Edit</button>`);
      if (v.status !== "published") buttons.push(`<button class="btn btn-primary btn-icon" data-schedule="${v.id}">Schedule</button>`);
      if (v.status === "published") buttons.push(`<button class="btn btn-cy btn-icon" data-schedule="${v.id}">Schedule again</button>`);

      return `<div class="variant-card" data-variant="${v.id}">
        <div class="variant-head">
          <span class="platform-badge ${esc(v.platform)}"><span class="pb-icon">${meta.icon}</span>${esc(meta.label)}</span>
          <span class="status-chip ${esc(v.status)}">${esc(v.status)}</span>
        </div>
        <div class="variant-content" data-content="${v.id}">${esc(v.content)}</div>
        <div class="variant-edit" data-editbox="${v.id}">
          <textarea class="input textarea" style="min-height:120px" data-editor="${v.id}">${esc(v.content)}</textarea>
          <div class="btn-row" style="margin-top:8px">
            <button class="btn btn-success btn-icon" data-save="${v.id}">Save</button>
            <button class="btn btn-icon" data-cancel="${v.id}">Cancel</button>
          </div>
        </div>
        ${st ? `<div class="meter">
          <div class="meter-top">
            <span>${st.chars.toLocaleString()} / ${st.max.toLocaleString()} chars</span>
            <span>#${st.hashtags}/${st.hashtagMax} · tone: ${esc(st.tone)}</span>
          </div>
          <div class="meter-bar"><div class="meter-fill ${meterClass}" style="width:${pct}%"></div></div>
        </div>` : ""}
        <div class="variant-actions">${buttons.join("")}</div>
      </div>`;
    })
    .join("");

  $$("[data-approve]").forEach((b) => b.addEventListener("click", () => act(`/api/variants/${b.dataset.approve}/approve`, "POST", "approved")));
  $$("[data-reject]").forEach((b) => b.addEventListener("click", () => act(`/api/variants/${b.dataset.reject}/reject`, "POST", "rejected")));
  $$("[data-edit]").forEach((b) => b.addEventListener("click", () => toggleEdit(b.dataset.edit, true)));
  $$("[data-cancel]").forEach((b) => b.addEventListener("click", () => toggleEdit(b.dataset.cancel, false)));
  $$("[data-save]").forEach((b) =>
    b.addEventListener("click", async () => {
      const id = b.dataset.save;
      const content = $(`[data-editor="${id}"]`).value;
      try {
        await api(`/api/variants/${id}`, { method: "PATCH", body: { content } });
        toast("Variant saved & re-validated", "ok");
        toggleEdit(id, false);
        await refresh();
      } catch (e) { toast(e.message, "err"); }
    })
  );
  $$("[data-schedule]").forEach((b) => b.addEventListener("click", () => openScheduleModal(b.dataset.schedule)));
}

function toggleEdit(id, open) {
  const card = document.querySelector(`[data-variant="${id}"]`);
  if (!card) return;
  card.querySelector(`[data-content]`).style.display = open ? "none" : "";
  card.querySelector(`[data-editbox]`).classList.toggle("open", open);
}

async function act(path, method, verb) {
  try {
    await api(path, { method });
    toast(`Variant ${verb}`, "ok");
    await refresh();
  } catch (e) { toast(e.message, "err"); }
}

/* ---------- schedules ---------- */

function renderSchedules() {
  const box = $("#schedules-table");
  const empty = $("#schedules-empty");
  empty.style.display = state.schedules.length ? "none" : "";
  if (!state.schedules.length) { box.innerHTML = ""; return; }

  box.innerHTML = `<table class="data">
    <thead><tr>
      <th>Platform</th><th>Scheduled</th><th>Status</th><th>Attempts</th><th>Actions</th>
    </tr></thead>
    <tbody>
      ${state.schedules.map((s) => {
        const meta = PLATFORM_META[s.platform] || { icon: "🌐", label: s.platform };
        const published = s.status === "published";
        const failed = s.status === "failed";
        return `<tr>
          <td><span class="platform-badge ${esc(s.platform)}" style="padding:2px 8px"><span class="pb-icon">${meta.icon}</span>${esc(meta.label)}</span></td>
          <td>${fmtDate(s.scheduled_at)} <span class="timeago">· ${s.scheduled_at <= Date.now() ? "due" : "upcoming"}</span></td>
          <td><span class="sched-status ${esc(s.status)}">${esc(s.status)}</span>
            ${s.error && s.status === "failed" ? `<div class="mono" style="color:var(--red);max-width:200px;overflow:hidden;text-overflow:ellipsis">${esc(s.error)}</div>` : ""}
          </td>
          <td class="mono">${s.attempts}</td>
          <td>
            <div class="btn-row">
              ${!published && !failed ? `<button class="btn btn-cy btn-icon" data-pub="${s.id}">Publish now</button>` : ""}
              <button class="btn btn-icon" data-open="${s.id}">Details</button>
            </div>
          </td>
        </tr>`;
      }).join("")}
    </tbody>
  </table>`;

  $$("[data-pub]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        const r = await api(`/api/schedules/${b.dataset.pub}/publish`, { method: "POST" });
        toast(r.result.skipped ? "Skipped — already published (idempotent)" : "Published ✓", r.result.ok ? "ok" : "err");
        await refresh();
      } catch (e) { toast(e.message, "err"); }
    })
  );
  $$("[data-open]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        const data = await api(`/api/schedules/${b.dataset.open}`);
        openScheduleDetails(data);
      } catch (e) { toast(e.message, "err"); }
    })
  );
}

function openScheduleDetails(data) {
  const s = data.schedule;
  const body = $("#modal-body");
  $("#modal-title").textContent = "Schedule details";
  body.innerHTML = `<div class="form-row"><label>Idempotency key</label>
    <div class="mono" style="word-break:break-all">${esc(s.idempotency_key)}</div></div>
    <div class="form-row"><label>Status</label><div class="sched-status ${esc(s.status)}">${esc(s.status)}</div></div>
    ${s.error ? `<div class="form-row"><label>Last error</label><div class="mono" style="color:var(--red)">${esc(s.error)}</div></div>` : ""}
    <div class="form-row"><label>Publish history</label>
      ${data.attempts.length ? `<table class="data"><thead><tr><th>Status</th><th>Provider</th><th>When</th></tr></thead><tbody>
        ${data.attempts.map((a) => `<tr><td><span class="sched-status ${esc(a.status)}">${esc(a.status)}</span></td>
          <td class="mono">${a.external_url ? `<a href="${esc(a.external_url)}" target="_blank">${esc(a.provider_message_id)}</a>` : esc(a.provider_message_id || "—")}</td>
          <td class="timeago">${timeAgo(a.created_at)}</td></tr>`).join("")}
      </tbody></table>` : `<div class="empty" style="padding:10px">No attempts yet</div>`}
    </div>`;
  openModal();
}

/* ---------- history ---------- */

function renderHistory() {
  const box = $("#history-table");
  const empty = $("#history-empty");
  empty.style.display = state.history.length ? "none" : "";
  if (!state.history.length) { box.innerHTML = ""; return; }
  box.innerHTML = `<table class="data">
    <thead><tr><th>Platform</th><th>Status</th><th>Provider</th><th>Result</th><th>When</th></tr></thead>
    <tbody>${state.history.map((a) => {
      const meta = PLATFORM_META[a.platform] || { icon: "🌐", label: a.platform };
      return `<tr>
        <td>${meta.icon} ${esc(meta.label)}</td>
        <td><span class="sched-status ${esc(a.status)}">${esc(a.status)}</span></td>
        <td class="mono">${esc(a.provider_message_id || "—")}</td>
        <td>${a.external_url ? `<a class="mono" href="${esc(a.external_url)}" target="_blank">link ↗</a>` : (a.error ? `<span class="mono" style="color:var(--red);max-width:260px;display:inline-block;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom" title="${esc(a.error)}">${esc(a.error)}</span>` : "—")}</td>
        <td class="timeago">${timeAgo(a.created_at)}</td>
      </tr>`;
    }).join("")}
    </tbody></table>`;
}

/* ---------- outbox ---------- */

function renderOutbox() {
  const box = $("#outbox-list");
  const empty = $("#outbox-empty");
  empty.style.display = state.outbox.length ? "none" : "";
  box.innerHTML = state.outbox.map((p) => {
    const meta = PLATFORM_META[p.platform] || { icon: "🌐", label: p.platform };
    return `<div class="outbox-item">
      <div class="ob-head"><span class="platform-badge ${esc(p.platform)}"><span class="pb-icon">${meta.icon}</span>${esc(meta.label)}</span><span class="timeago">${timeAgo(p.created_at)}</span></div>
      <div class="ob-body">${esc(p.content)}</div>
      <div class="mono" style="color:var(--muted);font-size:10px">key: ${esc(p.idempotency_key.slice(0, 36))}…</div>
    </div>`;
  }).join("");
}

/* ---------- ingest ---------- */

async function handleIngest() {
  if (state.busy) return;
  const activeTab = document.querySelector(".tab.active").dataset.tab;
  const body = {};
  if (activeTab === "markdown") {
    const markdown = $("#post-markdown").value.trim();
    const title = $("#post-title").value.trim();
    if (!markdown) { toast("Paste some Markdown first", "err"); return; }
    body.markdown = markdown;
    if (title) body.title = title;
  } else {
    const url = $("#post-url").value.trim();
    if (!url) { toast("Enter a URL first", "err"); return; }
    body.url = url;
  }

  state.busy = true;
  const btn = $("#ingest-btn");
  const msg = $("#ingest-msg");
  btn.disabled = true;
  msg.innerHTML = `<span class="loading-dot"></span>ingesting &amp; generating variants…`;
  try {
    const { post } = await api("/api/posts", { method: "POST", body });
    const { variants } = await api(`/api/posts/${post.id}/variants`, { method: "POST" });
    state.activePostId = post.id;
    msg.innerHTML = `<span class="msg ok">✓ ${variants.length} variants ready for review</span>`;
    await refresh();
    toast(`Campaign created — ${variants.length} variants to review`, "ok");
    if (activeTab === "markdown") { $("#post-markdown").value = ""; $("#post-title").value = ""; }
    else $("#post-url").value = "";
  } catch (e) {
    msg.innerHTML = `<span class="msg err">${esc(e.message)}</span>`;
    toast(e.message, "err");
  } finally {
    btn.disabled = false;
    state.busy = false;
    setTimeout(() => { msg.textContent = ""; }, 6000);
  }
}

/* ---------- demo ---------- */

async function runDemo() {
  if (state.busy) return;
  state.busy = true;
  const btn = $("#demo-btn");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> seeding…`;
  try {
    const demoMarkdown = `# How we cut meetings by 90%

For a year we ran a fully async engineering team — no standups, no planning
sessions, no status calls. Everything lives in a shared notebook. If it is not
written down, it does not exist. This post explains the three rules behind it.

Rule one: the only source of truth is the written artifact. Rule two: every
decision has a written owner and a date. Rule three: feedback happens in pull
requests, never in calls. Together they removed the biggest source of waste in
our week — context switching.

Since we shipped this system we cut meeting time by 90% and kept our release
cadence identical. If your team is tired of meetings, this post is the playbook
you can start on Monday.`;

    const { post } = await api("/api/posts", {
      method: "POST",
      body: { markdown: demoMarkdown, title: "How we cut meetings by 90%" },
    });
    const { variants } = await api(`/api/posts/${post.id}/variants`, { method: "POST" });
    for (const v of variants) await api(`/api/variants/${v.id}/approve`, { method: "POST" });

    // Publish one variant immediately (instant gratification), schedule the rest.
    const scheduleTarget = variants.find((v) => v.platform !== "telegram") || variants[0];
    const sched = await api(`/api/variants/${scheduleTarget.id}/schedule`, {
      method: "POST", body: { scheduled_at: new Date().toISOString() },
    });
    await api(`/api/schedules/${sched.schedule.id}/publish`, { method: "POST" });

    const second = variants.find((v) => v.id !== scheduleTarget.id);
    if (second) {
      await api(`/api/variants/${second.id}/schedule`, {
        method: "POST", body: { scheduled_at: new Date(Date.now() + 90_000).toISOString() },
      });
    }

    state.activePostId = post.id;
    await refresh();
    toast("Demo campaign seeded — watch the worker publish the next slot", "ok");
  } catch (e) {
    toast(`Demo failed: ${e.message}`, "err");
  } finally {
    btn.disabled = false;
    btn.innerHTML = "Load demo campaign";
    state.busy = false;
  }
}

/* ---------- schedule modal ---------- */

function openScheduleModal(variantId) {
  const body = $("#modal-body");
  $("#modal-title").textContent = "Schedule publish";
  const min = new Date(Date.now() - 60000).toISOString().slice(0, 16);
  body.innerHTML = `
    <div class="form-row"><label>Variant</label><div class="mono">${esc(variantId)}</div></div>
    <div class="form-row"><label>Publish at (local time)</label>
      <input type="datetime-local" id="sched-dt" class="input" min="${min}" value="${new Date(Date.now() + 60000).toISOString().slice(0, 16)}" />
    </div>
    <div class="btn-row" style="justify-content:flex-end">
      <button class="btn" id="modal-cancel2">Cancel</button>
      <button class="btn btn-primary" id="modal-submit">Schedule</button>
    </div>`;
  openModal();
  $("#modal-submit").addEventListener("click", async () => {
    const dt = $("#sched-dt").value;
    if (!dt) { toast("Pick a time", "err"); return; }
    try {
      await api(`/api/variants/${variantId}/schedule`, {
        method: "POST", body: { scheduled_at: new Date(dt).toISOString() },
      });
      toast("Scheduled — the durable worker will publish it", "ok");
      closeModal();
      await refresh();
    } catch (e) {
      toast(e.message, "err");
    }
  });
  $("#modal-cancel2").addEventListener("click", closeModal);
}

function openModal() { $("#modal").classList.remove("hidden"); }
function closeModal() { $("#modal").classList.add("hidden"); }

/* ---------- init ---------- */

function init() {
  $$(".tab").forEach((t) =>
    t.addEventListener("click", () => {
      $$(".tab").forEach((x) => x.classList.remove("active"));
      $$(".tab-pane").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      $(`#pane-${t.dataset.tab}`).classList.add("active");
    })
  );
  $("#ingest-btn").addEventListener("click", handleIngest);
  $("#demo-btn").addEventListener("click", runDemo);
  $("#modal-close").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

  loadPlatforms().then(refresh);
  setInterval(() => {
    if (document.querySelector(".variant-edit.open") || !$("#modal").classList.contains("hidden")) return;
    refresh().catch(() => {});
  }, 4000);
}

document.addEventListener("DOMContentLoaded", init);