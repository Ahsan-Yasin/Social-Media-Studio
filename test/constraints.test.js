import { test } from "node:test";
import assert from "node:assert/strict";
import { validateVariant } from "../src/constraints.js";

test("a too-long variant is blocked before review", () => {
  const check = validateVariant("x", "a".repeat(300));
  assert.equal(check.ok, false);
  assert.ok(check.errors.some((e) => e.includes("too long")));
});

test("a too-many-hashtags variant is blocked", () => {
  const check = validateVariant("x", "hello #one #two #three #four #five");
  assert.equal(check.ok, false);
  assert.ok(check.errors.some((e) => e.includes("too many hashtags")));
});

test("a tone-violating variant is blocked", () => {
  const check = validateVariant("linkedin", "Buy now and check out my profile #free");
  assert.equal(check.ok, false);
  assert.ok(check.errors.some((e) => e.includes("tone rule")));
});

test("a compliant variant passes for every platform", () => {
  const good = {
    telegram: "Great read on async work #tech",
    x: "Async teams win. #buildinpublic",
    linkedin: "A thoughtful analysis of asynchronous engineering teams.",
  };
  for (const [platform, content] of Object.entries(good)) {
    assert.equal(validateVariant(platform, content).ok, true, platform);
  }
});

test("x profile hard limit is enforced at exactly 280", () => {
  const ok = validateVariant("x", "a".repeat(280));
  assert.equal(ok.ok, true);
  const over = validateVariant("x", "a".repeat(281));
  assert.equal(over.ok, false);
});
