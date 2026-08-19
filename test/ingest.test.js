import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { makeApp, request, sampleMarkdown } from "./helpers.js";

test("ingest a pasted markdown post, then generate variants from the stored post only", async () => {
  const ctx = makeApp();
  const res = await request(ctx.app)
    .post("/api/posts")
    .send({ markdown: sampleMarkdown, title: "Async teams" })
    .expect(201);
  const post = res.body.post;
  assert.ok(post.id);
  assert.equal(post.title, "Async teams");
  assert.equal(post.body, sampleMarkdown);

  const gen = await request(ctx.app).post(`/api/posts/${post.id}/variants`).expect(201);
  const variants = gen.body.variants;
  assert.equal(variants.length, 3);
  const platforms = variants.map((v) => v.platform).sort();
  assert.deepEqual(platforms, ["linkedin", "telegram", "x"]);
  for (const v of variants) {
    assert.equal(v.post_id, post.id);
    assert.ok(v.content.length > 0);
    assert.equal(v.status, "draft");
    assert.ok(v.content.includes("Async"), `${v.platform} should be derived from the stored post`);
  }
});

test("ingest from a URL by fetching and storing plain text", async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(
      `<html><head><title>Remote Blog Post</title></head><body><article><p>Remote content body here.</p></article></body></html>`
    );
  });
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  try {
    const ctx = makeApp();
    const res = await request(ctx.app)
      .post("/api/posts")
      .send({ url: `http://127.0.0.1:${port}/blog` })
      .expect(201);
    assert.equal(res.body.post.title, "Remote Blog Post");
    assert.ok(res.body.post.body.includes("Remote content body here"));
    assert.equal(res.body.post.source_url, `http://127.0.0.1:${port}/blog`);

    const gen = await request(ctx.app)
      .post(`/api/posts/${res.body.post.id}/variants`)
      .expect(201);
    for (const v of gen.body.variants) {
      assert.ok(v.content.includes("Remote content body"), v.platform);
    }
  } finally {
    server.close();
  }
});

test("ingest with neither url nor markdown returns a clean 4xx", async () => {
  const ctx = makeApp();
  const res = await request(ctx.app).post("/api/posts").send({}).expect(400);
  assert.match(res.body.error, /url or markdown/);
});
