import assert from "node:assert/strict";
import test from "node:test";
import { reserveUploadSlot, releaseSubmittedPhoto } from "./rateLimit.js";
import { LOOK_CREDIT_COST, decideLookDebit } from "./lookDebit.js";

test("an admin shop can generate without consuming any balance or lookbook credits", () => {
  for (const balance of [0, 2, -1]) {
    assert.deepEqual(decideLookDebit({ plan: "admin", creditsUsed: 4, orgCreditsBalance: balance }),
      { ok: true, cost: 0, nextCreditsUsed: 4, nextOrgBalance: balance });
  }
});

test("ordinary administrator roles and unknown plans do not grant free try-ons", () => {
  for (const plan of ["org:admin", "trial", "starter", "growth", "none", "Admin"]) {
    assert.equal(decideLookDebit({ plan, creditsUsed: 0, orgCreditsBalance: 0 }).ok, false);
  }
});

test("one look costs exactly one credit", () => {
  assert.equal(LOOK_CREDIT_COST, 1);
});

test("happy path decrements the org balance and increments lookbook usage", () => {
  const d = decideLookDebit({ creditsUsed: 2, orgCreditsBalance: 50 });
  assert.deepEqual(d, { ok: true, cost: 1, nextCreditsUsed: 3, nextOrgBalance: 49 });
});

test("past usage never prevents another funded look", () => {
  assert.deepEqual(decideLookDebit({ creditsUsed: 150, orgCreditsBalance: 1 }), {
    ok: true,
    cost: 1,
    nextCreditsUsed: 151,
    nextOrgBalance: 0,
  });
});

test("insufficient org credits is refused", () => {
  const d = decideLookDebit({ creditsUsed: 0, orgCreditsBalance: 0 });
  assert.deepEqual(d, { ok: false, reason: "insufficient_org_credits" });
});

test("completed bridal uploads do not exhaust the address while unused URLs remain bounded", async () => {
  const ip = "try-on-test";
  for (let i = 0; i < 240; i++) {
    const register = await reserveUploadSlot(ip);
    assert.ok(register);
    await register(String(i));
    await releaseSubmittedPhoto(ip, String(i));
  }
  for (let i = 0; i < 120; i++) await (await reserveUploadSlot(ip))!(String(i));
  assert.equal(await reserveUploadSlot(ip), undefined);
  await releaseSubmittedPhoto("different-address", "0");
  await releaseSubmittedPhoto(ip, "not-issued");
  assert.equal(await reserveUploadSlot(ip), undefined);
  await releaseSubmittedPhoto(ip, "0");
  await releaseSubmittedPhoto(ip, "0");
  assert.ok(await reserveUploadSlot(ip));
  assert.equal(await reserveUploadSlot(ip), undefined);
});

test("an opted-in subscription carries excess usage without blocking brides", () => {
  assert.deepEqual(decideLookDebit({ orgCreditsBalance: -1, creditsUsed: 900, carry: true }), {
    ok: true,
    cost: 1,
    nextCreditsUsed: 901,
    nextOrgBalance: -2,
  });
});
