import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Stripe from "stripe";
import sharp from "sharp";
import { PGlite } from "@electric-sql/pglite";

test("verified onboarding, private catalog, fitting inbox and logout", async (t) => {
  const origin = "https://shop.example.invalid";
  Object.assign(process.env, {
    NODE_ENV: "production",
    GLIMPSE_STARTER_GOWNS: "true",
    LOG_LEVEL: "silent",
    APP_BASE_URL: origin,
    SHOP_AUTH_PROVIDER: "email",
    DATABASE_URL: "postgresql://localhost:5432/fixture",
    DATABASE_SCHEMA: "aislework",
    SESSION_SECRET: "synthetic-secret-only-for-local-integration-testing",
    UPLOAD_TOKEN_SECRET: "another-synthetic-secret-for-local-integration-testing",
    STRIPE_SECRET_KEY: "",
    STRIPE_WEBHOOK_SECRET: "whsec_syntheticshop",
    STRIPE_PRICE_CREDIT_PACK_10: "price_syntheticpack",
    RESEND_API_KEY: "re_fixture",
    EMAIL_FROM: "studio@example.invalid",
  });
  const mem = new PGlite();
  t.after(() => mem.close());
  const script = fileURLToPath(new URL("../../../../scripts/shop-schema.cjs", import.meta.url));
  const migration = execFileSync(process.execPath, [script], { encoding: "utf8" });
  await mem.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE TABLE public.organizations (id int);");
  const credentials = readFileSync(
    new URL("../../../../supabase/shop-credentials.sql", import.meta.url),
    "utf8",
  );
  await mem.exec("BEGIN;" + migration + credentials + "COMMIT;");
  for (const role of ["anon", "authenticated"]) {
    await mem.exec("SET ROLE " + role);
    await assert.rejects(mem.query("SELECT * FROM aislework.organizations"), /permission denied/);
    await mem.exec("RESET ROLE");
  }
  await mem.exec("SET ROLE aislework_api; SET search_path TO aislework;");
  const { pool } = await import("@workspace/db");
  t.after(() => pool.end());
  // Exercise the real Drizzle queries, including BEGIN / COMMIT, in isolated Postgres.
  const query = (q: string | { text: string; rowMode?: "array" }, args?: unknown[]) =>
    mem.query(typeof q === "string" ? q : q.text, args, {
      rowMode: typeof q === "string" ? "object" : (q.rowMode ?? "object"),
    });
  Object.assign(pool, { query, connect: async () => ({ query, release() {} }) });
  const realFetch = globalThis.fetch;
  let link = "";
  let rejectDelivery = false;
  const reminders: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(String(url), "https://api.resend.com/emails");
    const html = JSON.parse(String(init.body)).html;
    if (html.includes(origin + "/preferences#")) {
      reminders.push(JSON.parse(String(init.body)).subject);
      return Response.json({ id: "fixture" });
    }
    assert.ok(html.includes(origin + "/login#verify="));
    link = html.match(/#verify=([\w-]{43})/)[1];
    return rejectDelivery
      ? Response.json({ message: "Delivery failed" }, { status: 422 })
      : Response.json({ id: "fixture" });
  });
  const { default: app } = await import("../app.js");
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port + "/api";
  async function request(path: string, status: number, cookie = "", body?: object, source = origin) {
    const response = await realFetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { cookie, origin: source, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.text();
    assert.equal(response.status, status, path + " " + data.slice(0, 300));
    const cookies = response.headers.getSetCookie();
    return { data: data ? JSON.parse(data) : {}, cookies, cookie: cookies.at(-1)?.split(";")[0] ?? "" };
  }
  const { missingRequiredDatabaseSchema } = await import("../lib/databaseReadiness.js");
  assert.deepEqual(await missingRequiredDatabaseSchema(), []);
  const ready = (await request("/readyz", 503)).data.checks;
  assert.equal(ready.database, "ok");
  assert.equal(ready.auth, "ok");
  assert.equal(ready.billing, "degraded");
  await request("/org", 401);
  const first = { email: "Stylist@example.invalid", shopName: "Willow Bridal" };
  await request("/shop/link", 403, "", first, "https://untrusted.invalid");
  await request("/shop/link", 400, "", { ...first, shopName: "  " });
  rejectDelivery = true;
  await request("/shop/link", 503, "", first);
  await request("/shop/verify", 410, "", { token: link, email: first.email });
  rejectDelivery = false;
  const intent = await request("/shop/link", 204, "", first);
  assert.equal((await mem.query("SELECT * FROM organizations")).rows.length, 0);
  const verify = { token: link };
  await request("/shop/verify", 403, "", verify);
  await request("/shop/verify", 403, "", { ...verify, email: "someone@example.invalid" });
  const owner = await request("/shop/verify", 200, intent.cookie, verify);
  assert.match(owner.cookies.at(-1)!, /^__Host-aislework=.*HttpOnly; Secure; SameSite=Lax/);
  await request("/shop/verify", 410, intent.cookie, verify);
  const { data: org } = await request("/org", 200, owner.cookie);
  assert.equal(org.venues.length, 1);
  assert.equal(org.organization.creditsBalance, 5);
  assert.equal(org.venues[0].name, first.shopName);
  const workEmail = first.email.toLowerCase();
  await request("/shop/link", 204, "", { email: workEmail, shopName: "Do not overwrite" });
  const repeat = await request("/shop/verify", 200, "", { token: link, email: workEmail });
  assert.equal(repeat.data.shopName, first.shopName);
  assert.equal((await mem.query("SELECT * FROM organizations")).rows.length, 1);
  assert.equal((await mem.query("SELECT * FROM venues")).rows.length, 1);
  const firstSamples = (await request("/dresses", 200, repeat.cookie)).data.dresses;
  const expectedSkus = ["GL-SAMPLE-01", "GL-SAMPLE-02"];
  assert.deepEqual(firstSamples.map((d: { sku: string }) => d.sku).sort(), expectedSkus);
  const dress = await request("/dresses", 201, owner.cookie, { sku: "W-10", styleName: "Celine" });
  const look = {
    shopId: org.venues[0].id,
    dressIds: [dress.data.id],
    expiresInDays: 7,
    purpose: "pre_appointment",
  };
  const book = await request("/lookbooks", 201, owner.cookie, look);
  await request("/try/" + book.data.token, 200);
  await request("/leads", 201, "", { lookbookToken: book.data.token, email: "bride@example.invalid" });
  assert.equal((await request("/leads", 200, owner.cookie)).data.leads.length, 1);

  await t.test("only settled, consented previews can request the gown once per session", async () => {
    const fitting = {
      lookbookToken: book.data.token,
      email: "in-store@example.invalid",
      shareToken: "synthetic-private-fitting",
    };
    const session = await mem.query<{ id: number }>(
      "INSERT INTO couple_sessions (venue_id,status,style_id,couple_email,share_token) VALUES ($1,'processing',$2,$3,$4) RETURNING id",
      [look.shopId, "dress:" + dress.data.id, fitting.email, fitting.shareToken],
    );
    const id = session.rows[0]!.id;
    await mem.query(
      "INSERT INTO consent_records (session_id, lookbook_id, subject_email, affirmative) VALUES ($1, $2, $3, true)",
      [id, book.data.id, fitting.email],
    );
    await request("/leads", 400, "", fitting);
    await mem.query("UPDATE couple_sessions SET status='failed' WHERE id=$1", [id]);
    await request("/leads", 400, "", { ...fitting, email: "unrelated@example.invalid" });
    const second = await request("/lookbooks", 201, owner.cookie, look);
    await request("/leads", 400, "", { ...fitting, lookbookToken: second.data.token });
    const captured = await request("/leads", 201, "", fitting);
    assert.equal((await request("/leads", 201, "", fitting)).data.id, captured.data.id);
    const inbox = (await request("/leads", 200, owner.cookie)).data.leads;
    assert.equal(inbox.length, 2);
    assert.equal(inbox[0].gown, "Celine");
    assert.equal(inbox[0].sku, "W-10");
    assert.equal(inbox[0].email, fitting.email);
    assert.ok(!JSON.stringify(inbox).includes(fitting.shareToken));
    await mem.query("UPDATE couple_sessions SET status='ready' WHERE id=$1", [id]);
    await request("/leads", 201, "", fitting);
    await mem.query("UPDATE consent_records SET revoked_at=now() WHERE session_id=$1", [id]);
    await request("/leads", 400, "", fitting);
    await mem.query("UPDATE lookbooks SET status='revoked' WHERE id=$1", [second.data.id]);
    await request("/leads", 404, "", { lookbookToken: second.data.token, email: fitting.email });
    await mem.query("UPDATE lookbooks SET status='active', expires_at=now()-interval '1 day' WHERE id=$1", [
      second.data.id,
    ]);
    await request("/leads", 404, "", { lookbookToken: second.data.token, email: fitting.email });
  });

  await t.test(
    "retail platform isolates rooms, protects polls, books one bride and attributes a sale",
    async () => {
      const { hash } = await import("../retail/common.js");
      const shop = async (body: object, status = 200) =>
        (await request("/retail/shop", status, owner.cookie, body)).data;
      const catalog = (await request("/lookbooks", 201, owner.cookie, { ...look, purpose: "open_catalog" }))
        .data;
      await request("/retail/shop", 401, "", { action: "overview" });
      await request("/retail/shop", 403, owner.cookie, { action: "overview" }, "https://untrusted.invalid");
      await shop({
        action: "store",
        book: catalog.id,
        shop: look.shopId,
        follow: true,
        address: "Market Street",
        delay: 24,
      });
      assert.equal((await request("/retail/store/" + org.venues[0].slug, 200)).data.token, catalog.token);
      const open = { token: catalog.token, owner: "a".repeat(64) };
      const command = async (input: object, status = 200) =>
        (await request("/retail/room", status, "", { ...open, ...input })).data;
      await command({ action: "open", source: "social" });
      await command({
        action: "save",
        preferences: { shape: "Fitted", neckline: "", fabric: "", budget: 2000 },
        stylist: false,
        follow: true,
      });
      const roomId = (
        await mem.query<{ id: number }>("select id from retail_rooms where owner_hash=$1", [hash(open.owner)])
      ).rows[0]!.id;
      const fixture = async (room: number, token: string) => {
        const id = (
          await mem.query<{ id: number }>(
            "insert into couple_sessions(venue_id,status,style_id,couple_email,share_token) values($1,'ready',$2,'synthetic@example.invalid',$3) returning id",
            [look.shopId, "dress:" + dress.data.id, token],
          )
        ).rows[0]!.id;
        await mem.query("insert into generated_assets(session_id,object_key)values($1,$2)", [
          id,
          "/objects/synthetic-" + id + ".jpg",
        ]);
        await mem.query(
          "insert into consent_records(session_id,lookbook_id,subject_email,affirmative,retention_expires_at) values($1,$2,'synthetic@example.invalid',true,now()+interval '1 day')",
          [id, catalog.id],
        );
        await mem.query("insert into retail_looks(room_id,session_id,dress_id)values($1,$2,$3)", [
          room,
          id,
          dress.data.id,
        ]);
        return id;
      };
      const session = await fixture(roomId, "f".repeat(40));
      assert.equal((await shop({ action: "overview" })).clients.length, 0);
      const me = await command({
        action: "save",
        preferences: { shape: "Fitted", neckline: "", fabric: "", budget: 1500 },
        stylist: true,
        follow: true,
      });
      assert.equal(me.looks[0].id, session);
      await request("/try/looks/" + "f".repeat(40) + "/forget", 403, "", {});
      const { deliverDue } = await import("../retail/delivery.js");
      await deliverDue();
      await deliverDue();
      assert.deepEqual(reminders, ["Confirm your fitting reminder"]);
      const subscriptionKey = (
        await mem.query<{ unsubscribe_key: string }>("select unsubscribe_key from retail_rooms where id=$1", [
          roomId,
        ])
      ).rows[0]!.unsubscribe_key;
      await request("/retail/subscription", 200, "", { action: "confirm", key: subscriptionKey });
      await deliverDue();
      assert.equal(reminders.length, 1);
      await mem.query("update retail_outbox set due_at=now() where purpose='reminder' and room_id=$1", [
        roomId,
      ]);
      await deliverDue();
      await deliverDue();
      assert.deepEqual(reminders, ["Confirm your fitting reminder", "Revisit your bridal collection"]);
      const other = "b".repeat(64);
      assert.equal((await command({ action: "open", owner: other })).looks.length, 0);
      await command({ action: "rank", owner: other, sessions: [session] }, 409);
      await command({ action: "rank", sessions: [session] });
      const { poll } = await command({ action: "share", enabled: true });
      const vote = { poll, voter: "d".repeat(64), action: "vote", love: true, session };
      for (let i = 0; i < 2; i++) {
        const response = await request("/retail/ballot", 200, "", vote);
        assert.equal(response.data.looks[0].votes, 1);
        assert.ok(!JSON.stringify(response.data).includes("token"));
      }
      await command({ action: "share", enabled: false });
      await request("/retail/ballot", 404, "", vote);
      await command({ action: "request", session, owner: other }, 404);
      await command({ action: "request", session });
      assert.equal((await command({ action: "request", session })).looks[0].requested, true);
      const slot = {
        action: "slot",
        shop: look.shopId,
        minutes: 60,
        count: 2,
        starts: new Date(Date.now() + 86400000).toISOString(),
      };
      await shop(slot);
      await shop(slot, 409);
      const booking = {
        action: "book",
        slot: (await command({ action: "open" })).slots[0].id,
        name: "Alice",
        session,
      };
      await command({ ...booking, owner: other }, 404);
      await command(booking);
      await command(booking, 409);
      const otherId = (
        await mem.query<{ id: number }>("select id from retail_rooms where owner_hash=$1", [hash(other)])
      ).rows[0]!.id;
      const session2 = await fixture(otherId, "g".repeat(40));
      await command({ ...booking, owner: other, session: session2 }, 409);
      await command({ action: "cancel", owner: other, slot: booking.slot }, 404);
      await command({ action: "cancel", slot: booking.slot });
      await command(booking);
      const overview = await shop({ action: "overview" });
      assert.equal(overview.clients.length, 1);
      assert.deepEqual(overview.clients[0].styles, ["Celine"]);
      assert.equal(overview.clients[0].votes, 1);
      assert.equal(overview.slots[0].email, "synthetic@example.invalid");
      const lead = overview.slots[0].lead;
      const body = {
        action: "deal",
        lead,
        stage: "won",
        product: dress.data.id,
        amount: 177700,
        notes: "In store",
      };
      await shop({ ...body, product: 210000 }, 404);
      await shop(body);
      await shop(body);
      const sales = await shop({ action: "overview" });
      assert.equal(sales.leads.filter((l: { stage: string }) => l.stage === "won").length, 1);
      assert.equal(sales.leads[0].amount, 177700);
      const sub = (
        await mem.query<{ unsubscribe_key: string }>("select unsubscribe_key from retail_rooms where id=$1", [
          roomId,
        ])
      ).rows[0]!.unsubscribe_key;
      await request("/retail/subscription", 200, "", { action: "confirm", key: sub });
      await request("/retail/subscription", 200, "", { action: "stop", key: sub });
      assert.equal((await command({ action: "open" })).follow, false);
      await shop({ action: "revoke", book: catalog.id });
      await command({ action: "open" }, 404);
      await request("/retail/store/" + org.venues[0].slug, 404);
    },
  );

  await t.test(
    "expired photo cleanup preserves claimed and fresh uploads and retries storage failures",
    async () => {
      const { deleteExpiredUpload } = await import("../lib/expireUpload.js");
      const create = async (key: string, expires: Date, consumed: Date | null) => {
        const inserted = await mem.query<{ id: number }>(
          "INSERT INTO upload_intents (object_key, venue_id, purpose, original_name, content_type, size_bytes, expires_at, consumed_at) VALUES ($1,$2,'couple','photo.jpg','image/jpeg',1024,$3,$4) RETURNING id",
          [key, look.shopId, expires, consumed],
        );
        return inserted.rows[0]!.id;
      };
      const past = new Date(Date.now() - 300000);
      const expired = await create("expired", past, null);
      const claimed = await create("claimed", past, new Date());
      const fresh = await create("fresh", new Date(Date.now() + 300000), null);
      const removed: string[] = [];
      const remove = async (key: string) => {
        removed.push(key);
      };
      assert.equal(await deleteExpiredUpload(claimed, remove), false);
      assert.equal(await deleteExpiredUpload(fresh, remove), false);
      await assert.rejects(
        deleteExpiredUpload(expired, async () => {
          throw new Error("offline");
        }),
        /offline/,
      );
      assert.equal(await deleteExpiredUpload(expired, remove), true);
      assert.equal(await deleteExpiredUpload(expired, remove), false);
      assert.deepEqual(removed, ["expired"]);
      assert.equal((await mem.query("SELECT id FROM upload_intents")).rows.length, 2);
    },
  );

  const otherIntent = await request("/shop/link", 204, "", { email: "second@example.invalid" });
  await request("/shop/verify", 409, otherIntent.cookie, { token: link });
  const other = await request("/shop/verify", 200, otherIntent.cookie, {
    token: link,
    shopName: "Second Shop",
  });
  const otherSamples = (await request("/dresses", 200, other.cookie)).data.dresses;
  assert.deepEqual(otherSamples.map((d: { sku: string }) => d.sku).sort(), expectedSkus);
  for (const sample of otherSamples) {
    assert.ok(!firstSamples.some((d: { id: number }) => d.id === sample.id));
    await request("/storage" + sample.frontImageObjectKey, 403, owner.cookie);
  }
  for (const table of ["lookbooks", "leads"]) {
    assert.deepEqual((await request("/" + table, 200, other.cookie)).data[table], []);
  }
  await request("/lookbooks", 400, other.cookie, look);
  const isolated = (await request("/retail/shop", 200, other.cookie, { action: "overview" })).data;
  assert.deepEqual(isolated.inventory.map((item: { sku: string }) => item.sku).sort(), expectedSkus);
  for (const field of ["clients", "leads", "slots", "books"]) assert.deepEqual(isolated[field], []);
  await request("/retail/shop", 404, other.cookie, {
    action: "editGown",
    dress: dress.data.id,
    price: 0,
    status: "discontinued",
    silhouette: "",
    neckline: "",
    fabric: "",
  });
  // Signed webhook delivery is independent of the Checkout API key. Test the
  // raw-body verification and the actual unique ledger index with a retry.
  await request("/org/billing/checkout", 503, owner.cookie, { product: "credit_pack" });
  await mem.query("UPDATE organizations SET stripe_customer_id = 'cus_simulated' WHERE id=$1", [
    org.organization.id,
  ]);
  const payload = JSON.stringify({
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_example",
        customer: "cus_simulated",
        mode: "payment",
        payment_status: "paid",
        metadata: {
          application: "glimpse-bridal",
          bridalOrg: String(org.organization.id),
          bridalProduct: "credit_pack",
        },
      },
    },
  });
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload,
    secret: process.env.STRIPE_WEBHOOK_SECRET!,
  });
  const deliver = (sig: string) =>
    realFetch(base + "/billing/webhook", {
      headers: { "content-type": "application/json", "stripe-signature": sig },
      method: "POST",
      body: payload,
    });
  assert.equal((await deliver("invalid")).status, 400);
  assert.equal((await deliver(signature)).status, 200);
  assert.equal((await deliver(signature)).status, 200);
  assert.equal((await request("/org", 200, owner.cookie)).data.organization.creditsBalance, 15);
  assert.equal((await request("/org", 200, other.cookie)).data.organization.creditsBalance, 5);
  assert.equal((await request("/org/credit-history", 200, owner.cookie)).data.transactions.length, 1);
  await request("/shop/logout", 204, owner.cookie, {});
  await request("/shop/session", 401, owner.cookie);
  await request("/org", 401, owner.cookie);
  const expiring = await request("/shop/link", 204, "", first);
  await mem.exec(
    "UPDATE owner_login_tokens SET expires_at=now()-interval '1 hour'; UPDATE owner_sessions SET expires_at=now()-interval '1 hour'",
  );
  await request("/shop/verify", 410, expiring.cookie, { token: link });
  await request("/dresses", 401, other.cookie);
  process.env.SHOP_AUTH_PROVIDER = "password";
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  assert.deepEqual(await missingRequiredDatabaseSchema(), []);
  const { data: readiness } = await request("/readyz", 503);
  assert.equal(readiness.checks.auth, "ok");
  assert.equal(readiness.checks.email, "degraded");
  await request("/shop/link", 404, "", first);
  await request("/shop/verify", 404, "", { token: link });
  const ownerLogin = { email: first.email, password: "long unique password example" };
  const registration = { ...ownerLogin, shopName: "New independent boutique" };
  await request("/shop/register", 403, "", registration, "https://untrusted.invalid");
  await request("/shop/register", 400, "", { ...registration, password: "too short" });
  const joined = await request("/shop/register", 200, "", registration);
  assert.match(joined.data.recoveryKey, /^[A-Za-z0-9_-]{32}$/);
  assert.match(joined.cookies.at(-1)!, /^__Host-aislework=.*HttpOnly; Secure; SameSite=Lax/);
  const profile = (await request("/org", 200, joined.cookie)).data;
  assert.notEqual(profile.organization.id, org.organization.id);
  assert.equal(profile.organization.creditsBalance, 5);
  assert.equal(profile.venues.length, 1);
  await t.test(
    "a new shop can try both samples with real reference files and no catalog upload",
    async () => {
      const samples = (await request("/dresses", 200, joined.cookie)).data.dresses;
      assert.deepEqual(samples.map((d: { sku: string }) => d.sku).sort(), expectedSkus);
      const shopId = profile.venues[0].id;
      const dressIds = [];
      for (const sample of samples) {
        assert.deepEqual(sample.shopIds, [shopId]);
        assert.equal(sample.tryOnReady, true);
        assert.equal(sample.designer, "Glimpse sample");
        assert.equal(sample.priceCents, null);
        assert.ok(sample.frontImageObjectKey.startsWith("/objects/starter-gowns/" + sample.id + "/"));
        const route = "/storage" + sample.frontImageObjectKey;
        await request(route, 403);
        const response = await realFetch(base + route, { headers: { cookie: joined.cookie, origin } });
        assert.equal(response.status, 200);
        const metadata = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
        assert.equal(response.headers.get("content-type"), "image/" + metadata.format);
        assert.ok(metadata.width! >= 500 && metadata.height! >= 1000);
        dressIds.push(sample.id);
      }
      const { data: demo } = await request("/lookbooks", 201, joined.cookie, { ...look, shopId, dressIds });
      const room = (await request("/try/" + demo.token, 200)).data;
      assert.equal(room.usable, true);
      assert.deepEqual(
        room.dresses.map((d: { id: number }) => d.id),
        dressIds,
      );
      for (const sample of room.dresses) {
        const photo = await realFetch(base + "/storage" + sample.frontImageObjectKey);
        assert.equal(photo.status, 200);
        assert.ok((await photo.arrayBuffer()).byteLength > 8000);
      }
      assert.equal((await request("/org", 200, joined.cookie)).data.organization.creditsBalance, 5);
      const toggle = {
        action: "editGown",
        dress: samples[0].id,
        price: null,
        silhouette: samples[0].silhouette,
        neckline: samples[0].neckline,
        fabric: samples[0].fabric,
      };
      await request("/retail/shop", 200, joined.cookie, { ...toggle, status: "discontinued" });
      assert.equal((await request("/try/" + demo.token, 200)).data.dresses.length, 1);
      await request("/retail/shop", 200, joined.cookie, { ...toggle, status: "special_order" });
      assert.equal((await request("/try/" + demo.token, 200)).data.dresses.length, 2);
    },
  );
  assert.equal((await request("/shop/session", 200, joined.cookie)).data.email, workEmail);
  await request("/shop/register", 409, "", { ...registration, email: workEmail });
  assert.equal((await mem.query("SELECT * FROM organizations")).rows.length, 3);
  const rows = (
    await mem.query<{ password_hash: string; recovery_hash: string }>(
      "SELECT password_hash, recovery_hash FROM owner_credentials",
    )
  ).rows;
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].password_hash.includes(ownerLogin.password));
  assert.ok(!rows[0].recovery_hash.includes(joined.data.recoveryKey));
  await request("/shop/login", 401, "", { ...ownerLogin, password: "incorrect" });
  const login = await request("/shop/login", 204, "", ownerLogin);
  const reset = {
    email: workEmail,
    password: "another unique long password",
    recoveryKey: joined.data.recoveryKey,
  };
  await request("/shop/recover", 401, "", { ...reset, recoveryKey: "a".repeat(32) });
  const recovered = await request("/shop/recover", 200, "", reset);
  assert.notEqual(recovered.data.recoveryKey, reset.recoveryKey);
  await request("/shop/recover", 401, "", reset);
  await request("/shop/session", 401, login.cookie);
  await request("/shop/session", 401, joined.cookie);
  await request("/shop/login", 401, "", ownerLogin);
  await request("/org", 200, recovered.cookie);
  await request("/shop/logout", 204, recovered.cookie, {});
  await request("/org", 401, recovered.cookie);
  const open = await request("/shop/login", 204, "", { email: workEmail, password: reset.password });
  assert.equal((await request("/org", 200, open.cookie)).data.organization.id, profile.organization.id);
  await t.test("new locations do not duplicate samples and the rollout can be paused", async () => {
    const newLocation = { name: "Additional Boutique", slug: "additional-boutique", ownerEmail: workEmail };
    const current = (await request("/dresses", 200, open.cookie)).data.dresses;
    assert.equal(current.length, 2);
    await request("/venues", 201, open.cookie, newLocation);
    assert.deepEqual((await request("/dresses", 200, open.cookie)).data.dresses, current);

    process.env.GLIMPSE_STARTER_GOWNS = "false";
    const paused = await request("/shop/register", 200, "", {
      ...registration,
      email: "paused@example.invalid",
    });
    assert.deepEqual((await request("/dresses", 200, paused.cookie)).data.dresses, []);
    const photo = await realFetch(base + "/storage" + current[0].frontImageObjectKey);
    assert.equal(photo.status, 200);
    await photo.arrayBuffer();
    process.env.GLIMPSE_STARTER_GOWNS = "true";
    await request("/venues", 201, paused.cookie, { ...newLocation, slug: "paused-boutique" });
    assert.deepEqual((await request("/dresses", 200, paused.cookie)).data.dresses, []);
  });
  await t.test("existing catalogs get the missing samples once, across locations", async () => {
    const rollout = readFileSync(
      new URL("../../../../supabase/backfill-starter-gowns.sql", import.meta.url),
      "utf8",
    );
    const before = (await request("/dresses", 200, open.cookie)).data.dresses;
    type Rollout = { gowns_added: number; front_photos_added: number };
    const inserted = await mem.query<Rollout>(rollout);
    assert.equal(Number(inserted.rows[0].gowns_added), 2);
    assert.equal(Number(inserted.rows[0].front_photos_added), 2);
    const pausedShop = await mem.query<{ sku: string; coverage: string; object_key: string }>(`
      select sku, cardinality(shop_ids) locations, coverage, object_key
      from dresses d join dress_media m on m.dress_id = d.id
      where cardinality(shop_ids) = 2 order by sku
    `);
    assert.deepEqual(
      pausedShop.rows.map((row) => row.sku),
      expectedSkus,
    );
    for (const row of pausedShop.rows) {
      assert.equal(row.coverage, "front");
      assert.match(String(row.object_key), /^\/objects\/starter-gowns\/\d+\/(linden\.jpg|faye\.webp)$/);
    }
    const repeated = await mem.query<Rollout>(rollout);
    assert.equal(Number(repeated.rows[0].gowns_added), 0);
    assert.equal(Number(repeated.rows[0].front_photos_added), 0);
    assert.deepEqual((await request("/dresses", 200, open.cookie)).data.dresses, before);
  });
  process.env.SHOP_AUTH_PROVIDER = "email";
  process.env.RESEND_API_KEY = "re_fixture";
  process.env.EMAIL_FROM = "studio@example.invalid";
  await request("/org", 401, open.cookie);
  await mem.exec("RESET ROLE");
  assert.equal((await mem.query("SELECT * FROM public.organizations")).rows.length, 0);
});
