// Temporary sandbox listener. Keep isolated from production secrets and networks.
// Only the real application's webhook route is reachable from the outside.
// The app, sessions, database and anonymized test evidence live in memory.
import { createRequire } from "node:module";
import { randomBytes, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import assert from "node:assert/strict";
const require = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const Stripe = require("stripe");
const env = process.env;
if (env.DATABASE_URL || env.STRIPE_SECRET_KEY || env.SUPABASE_URL || env.STRIPE_WEBHOOK_SECRET)
  throw Error("Use a clean test service only");
const host = env.QA_BIND === "external" ? "0.0.0.0" : "127.0.0.1";
const origin = "https://test-shop.invalid";
const customers = [env.QA_CUSTOMER_A, env.QA_CUSTOMER_B];
const ready = Boolean(
  env.QA_SIGNING_SECRET?.startsWith("whsec_") &&
  customers.every((x) => /^cus_[a-zA-Z0-9]+$/.test(x)) &&
  new Set(customers).size === 2 &&
  [env.QA_PACK, env.QA_STARTER, env.QA_GROWTH].every((p) => /^price_[a-zA-Z0-9]+$/.test(p)),
);
const random = () => randomBytes(32).toString("hex");
const run = random().slice(0, 10);
Object.assign(env, {
  NODE_ENV: "production",
  LOG_LEVEL: "silent",
  APP_BASE_URL: origin,
  SHOP_AUTH_PROVIDER: "password",
  GLIMPSE_STARTER_GOWNS: "false",
  SESSION_SECRET: random(),
  UPLOAD_TOKEN_SECRET: random(),
  DATABASE_URL: "postgresql://localhost:1/isolated",
  DATABASE_SCHEMA: "aislework",
  STRIPE_WEBHOOK_SECRET: env.QA_SIGNING_SECRET || "",
  STRIPE_PRICE_STARTER_MONTHLY: env.QA_STARTER || "",
  STRIPE_PRICE_GROWTH_MONTHLY: env.QA_GROWTH || "",
  STRIPE_PRICE_CREDIT_PACK_10: env.QA_PACK || "",
});
const mem = new PGlite();
const schema =
  execFileSync(process.execPath, ["scripts/shop-schema.cjs"], { encoding: "utf8" }) +
  readFileSync("supabase/shop-credentials.sql", "utf8");
await mem.exec(
  "BEGIN; CREATE ROLE anon; CREATE ROLE authenticated;" +
    schema +
    " COMMIT; SET ROLE aislework_api; SET search_path TO aislework;",
);
const { pool } = await import("../lib/db/src/index.ts");
const query = (q, args) =>
  mem.query(typeof q === "string" ? q : q.text, args, {
    rowMode: typeof q === "string" ? "object" : q.rowMode || "object",
  });
Object.assign(pool, { query, connect: async () => ({ query, release() {} }) });
const { default: app } = await import("../artifacts/api-server/src/app.ts");
const inner = app.listen(0, "127.0.0.1");
await once(inner, "listening");
const root = "http://127.0.0.1:" + inner.address().port + "/api";
const sessions = [];
const shops = ["Alpine", "Bay", "Control"];
for (const [i, name] of shops.entries()) {
  const r = await fetch(root + "/shop/register", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify({
      shopName: "Glimpse QA " + name,
      email: run + "-" + i + "@example.invalid",
      password: random(),
    }),
  });
  assert.equal(r.status, 200, "Shop registration failed");
  sessions.push(r.headers.getSetCookie().at(-1).split(";")[0]);
  if (ready && i < 2)
    await mem.query("update organizations set stripe_customer_id=$1 where id=$2", [customers[i], i + 1]);
}
async function snapshot() {
  const results = [];
  for (const [i, cookie] of sessions.entries()) {
    const get = async (path) => {
      const r = await fetch(root + path, { headers: { cookie, origin } });
      assert.equal(r.status, 200);
      return r.json();
    };
    const { organization: o } = await get("/org");
    assert.equal(o.id, i + 1);
    const { transactions } = await get("/org/credit-history");
    const ledger = transactions.map(({ reason, delta }) => [reason, delta]);
    assert.equal(
      ledger.reduce((n, [, delta]) => n + delta, 5),
      o.creditsBalance,
    );
    results.push({ shop: shops[i], balance: o.creditsBalance, packs: o.packCredits, plan: o.plan, ledger });
  }
  return results;
}
const start = Date.now(),
  accepted = [];
let state = await snapshot();
const initial = JSON.stringify(state[2]);
const hash = (id) => createHash("sha256").update(id).digest("hex").slice(0, 16);
const path = "/api/billing/webhook";
async function deliver(payload, sig) {
  return (
    await fetch(new URL(path, root), {
      method: "POST",
      headers: { "Content-Type": "application/json", "Stripe-Signature": sig },
      body: payload,
    })
  ).status;
}
async function verify(payload, sig) {
  let event;
  try {
    event = Stripe.webhooks.constructEvent(payload, sig, env.QA_SIGNING_SECRET);
  } catch {
    return 400;
  }
  if (event.livemode !== false || !event.id || !event.data?.object || event.data.object.livemode !== false)
    return 403;
  const obj = event.data.object;
  const i = customers.indexOf(obj.customer);
  if (i < 0) return 204;
  const eventHash = hash(event.id);
  const before = state[i].balance;
  const bad = await deliver(Buffer.concat([payload, Buffer.from(" ")]), sig);
  if (bad !== 400) throw Error("Modified body accepted");
  const first = await deliver(payload, sig);
  if (first !== 200) return 500;
  const applied = await snapshot();
  const replay = await deliver(payload, sig);
  const after = await snapshot();
  const once = JSON.stringify(applied) === JSON.stringify(after);
  const isolation = after.every((s, j) => i === j || JSON.stringify(s) === JSON.stringify(state[j]));
  if (!once || !isolation || replay !== 200 || JSON.stringify(after[2]) !== initial)
    throw Error("Ledger invariant failed");
  state = after;
  const proof = {
    eventHash,
    objectHash: hash(obj.id),
    type: event.type,
    shop: shops[i],
    before,
    after: state[i].balance,
    first,
    replay,
    tampered: bad,
    once,
    isolation,
  };
  if (!accepted.some((e) => e.eventHash === eventHash)) accepted.push(proof);
  if (accepted.length > 64) accepted.shift();
  console.log(JSON.stringify(proof));
  return 200;
}
let chain = Promise.resolve();
const external = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json");
  const reply = (status, data = {}) => {
    res.writeHead(status);
    res.end(JSON.stringify(data));
  };
  if (req.method === "GET" && req.url === "/health") return reply(200, { testOnly: true, ready });
  if (Date.now() - start > 2 * 3600000) return reply(410);
  if (req.method === "GET" && req.url.split("?")[0] === "/results")
    return reply(200, { testOnly: true, run, ready, state, accepted });
  if (req.method !== "POST" || req.url !== path) return reply(404);
  if (!ready) return reply(503);
  const sig = req.headers["stripe-signature"];
  if (typeof sig !== "string") return reply(400);
  try {
    const chunks = [];
    let size = 0;
    for await (const part of req) {
      size += part.length;
      if (size > 256 * 1024) return reply(413);
      chunks.push(part);
    }
    const job = chain.then(() => verify(Buffer.concat(chunks), sig));
    chain = job.catch(() => {});
    reply(await job);
  } catch {
    reply(500);
  }
});
external.listen(Number(env.PORT || 4447), host);
await once(external, "listening");
console.log("Isolated Stripe test receiver ready", ready);
