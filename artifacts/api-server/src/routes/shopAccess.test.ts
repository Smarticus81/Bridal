import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

test("access requests need private storage, work without the shop database and deduplicate retries", async (t) => {
  let isPublic = true;
  const objects = new Map<string, string>();
  const storage = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET" && req.url === "/storage/v1/bucket/fixture") {
      res.end(JSON.stringify({ name: "fixture", public: isPublic }));
      return;
    }
    const key = req.url ?? "";
    if (
      req.method !== "POST" ||
      !/^\/storage\/v1\/object\/fixture\/shop-access\/[a-f0-9]{64}\.json$/.test(key)
    ) {
      res.writeHead(404).end("{}");
      return;
    }
    if (objects.has(key)) {
      res.writeHead(400).end(JSON.stringify({ statusCode: "409", message: "The resource already exists" }));
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    objects.set(key, body);
    res.end(JSON.stringify({ Key: key }));
  });
  const url = (address: AddressInfo) => "http://127.0.0.1:" + address.port;
  storage.listen(0, "127.0.0.1");
  await once(storage, "listening");
  const env = process.env;
  t.after(() => {
    storage.close();
    process.env = env;
  });
  process.env = {
    ...env,
    NODE_ENV: "test",
    SUPABASE_URL: url(storage.address() as AddressInfo),
    SUPABASE_SERVICE_ROLE_KEY: "fixture",
    SUPABASE_STORAGE_BUCKET: "fixture",
  };
  for (const key of [
    "DATABASE_URL",
    "CLERK_SECRET_KEY",
    "CLERK_PUBLISHABLE_KEY",
    "VITE_CLERK_PUBLISHABLE_KEY",
  ]) {
    delete process.env[key];
  }
  const app = (await import("../app.js")).default;
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const post = (shopName: string, plan = "growth") =>
    fetch(url(server.address() as AddressInfo) + "/api/shop-access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shopName, plan, email: "Owner@example.invalid" }),
    });
  assert.equal((await post(" ")).status, 400);
  assert.equal((await post("Shop", "unknown")).status, 400);
  assert.equal((await post("Shop")).status, 503);
  assert.equal(objects.size, 0);
  isPublic = false;
  assert.equal((await post(" Shop ")).status, 204);
  assert.equal((await post("Shop")).status, 204);
  assert.equal(objects.size, 1);
  const data = JSON.parse([...objects.values()][0]!);
  assert.equal(data.shopName, "Shop");
  assert.equal(data.plan, "growth");
  assert.equal(data.email, "owner@example.invalid");
});
