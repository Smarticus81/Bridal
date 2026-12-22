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
    STRIPE_SECRET_KEY: "sk_test_local_fixture",
    STRIPE_WEBHOOK_SECRET: "",
    STRIPE_PRICE_STARTER_MONTHLY: "price_starter",
    STRIPE_PRICE_GROWTH_MONTHLY: "price_growth",
    STRIPE_PRICE_CREDIT_PACK_10: "price_syntheticpack",
    RESEND_API_KEY: "re_fixture",
    EMAIL_FROM: "studio@example.invalid",
  });
  const mem = new PGlite();
  t.after(() => mem.close());
  const script = fileURLToPath(new URL("../../../../scripts/shop-schema.cjs", import.meta.url));
  const migration = execFileSync(process.execPath, [script], {
    encoding: "utf8",
  });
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
  Object.assign(pool, {
    query,
    connect: async () => ({ query, release() {} }),
  });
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
    return {
      data: data ? JSON.parse(data) : {},
      cookies,
      cookie: cookies.at(-1)?.split(";")[0] ?? "",
    };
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
  await request("/shop/verify", 403, "", {
    ...verify,
    email: "someone@example.invalid",
  });
  const owner = await request("/shop/verify", 200, intent.cookie, verify);
  assert.match(owner.cookies.at(-1)!, /^__Host-aislework=.*HttpOnly; Secure; SameSite=Lax/);
  await request("/shop/verify", 410, intent.cookie, verify);
  const { data: org } = await request("/org", 200, owner.cookie);
  assert.equal(org.venues.length, 1);
  assert.equal(org.organization.creditsBalance, 5);
  assert.equal(org.venues[0].name, first.shopName);
  const workEmail = first.email.toLowerCase();
  await request("/shop/link", 204, "", {
    email: workEmail,
    shopName: "Do not overwrite",
  });
  const repeat = await request("/shop/verify", 200, "", {
    token: link,
    email: workEmail,
  });
  assert.equal(repeat.data.shopName, first.shopName);
  assert.equal((await mem.query("SELECT * FROM organizations")).rows.length, 1);
  assert.equal((await mem.query("SELECT * FROM venues")).rows.length, 1);
  const firstSamples = (await request("/dresses", 200, repeat.cookie)).data.dresses;
  const expectedSkus = ["GL-SAMPLE-01", "GL-SAMPLE-02"];
  assert.deepEqual(firstSamples.map((d: { sku: string }) => d.sku).sort(), expectedSkus);
  const dress = await request("/dresses", 201, owner.cookie, {
    sku: "W-10",
    styleName: "Celine",
  });
  const look = {
    shopId: org.venues[0].id,
    dressIds: [dress.data.id],
    expiresInDays: 7,
    purpose: "pre_appointment",
  };
  const book = await request("/lookbooks", 201, owner.cookie, look);
  await request("/try/" + book.data.token, 200);
  await request("/leads", 201, "", {
    lookbookToken: book.data.token,
    email: "bride@example.invalid",
  });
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
    await request("/leads", 400, "", {
      ...fitting,
      email: "unrelated@example.invalid",
    });
    const second = await request("/lookbooks", 201, owner.cookie, look);
    await request("/leads", 400, "", {
      ...fitting,
      lookbookToken: second.data.token,
    });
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
    await request("/leads", 404, "", {
      lookbookToken: second.data.token,
      email: fitting.email,
    });
    await mem.query("UPDATE lookbooks SET status='active', expires_at=now()-interval '1 day' WHERE id=$1", [
      second.data.id,
    ]);
    await request("/leads", 404, "", {
      lookbookToken: second.data.token,
      email: fitting.email,
    });
  });

  await t.test(
    "retail platform isolates rooms, protects polls, books one bride and attributes a sale",
    async () => {
      const { hash } = await import("../retail/common.js");
      const shop = async (body: object, status = 200) =>
        (await request("/retail/shop", status, owner.cookie, body)).data;
      const catalog = (
        await request("/lookbooks", 201, owner.cookie, {
          ...look,
          purpose: "open_catalog",
        })
      ).data;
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
        preferences: {
          shape: "Fitted",
          neckline: "",
          fabric: "",
          budget: 2000,
        },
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
        preferences: {
          shape: "Fitted",
          neckline: "",
          fabric: "",
          budget: 1500,
        },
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
      await request("/retail/subscription", 200, "", {
        action: "confirm",
        key: subscriptionKey,
      });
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
      const vote = {
        poll,
        voter: "d".repeat(64),
        action: "vote",
        love: true,
        session,
      };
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
      await shop({ ...slot, fittingRoom: 2 });
      await shop({ ...slot, fittingRoom: 2 }, 409);
      await shop({ ...slot, fittingRoom: 33 }, 400);
      assert.equal((await command({ action: "open" })).slots.length, 2);
      assert.equal((await shop({ action: "overview" })).slots.length, 4);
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
      assert.equal(sales.totals[0].sold, 177700);
      assert.equal(sales.revenue[0].amount, 177700);
      assert.equal((await shop({ action: "overview", search: "no-such-gown" })).leads.length, 0);
      const emptyPage = await shop({ action: "overview", page: 9 });
      assert.equal(emptyPage.leads.length, 0);
      assert.equal(emptyPage.totals[0].sold, 177700);
      const sub = (
        await mem.query<{ unsubscribe_key: string }>("select unsubscribe_key from retail_rooms where id=$1", [
          roomId,
        ])
      ).rows[0]!.unsubscribe_key;
      await request("/retail/subscription", 200, "", {
        action: "confirm",
        key: sub,
      });
      await request("/retail/subscription", 200, "", {
        action: "stop",
        key: sub,
      });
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

  const otherIntent = await request("/shop/link", 204, "", {
    email: "second@example.invalid",
  });
  await request("/shop/verify", 409, otherIntent.cookie, { token: link });
  const other = await request("/shop/verify", 200, otherIntent.cookie, {
    token: link,
    shopName: "Second Shop",
  });
  await t.test("catalog returns stable pages with full-shop search and no cross-shop records", async () => {
    const { organization, venues } = (await request("/org", 200, other.cookie)).data;
    const tenant = organization.id;
    await mem.query(
      `insert into dresses(organization_id,sku,style_name,designer,silhouette,price_cents,shop_ids)
      select $1,'page_'||i,'Fixture '||i,case when i=1 then 'Literal%_Studio' end,'A-line',i*100,ARRAY[$2::int]
      from generate_series(1,2500) i`,
      [tenant, venues[0].id],
    );
    try {
      const list = async (path: string) => (await request("/dresses?" + path, 200, other.cookie)).data;
      const first = await list("page=0"),
        second = await list("page=1"),
        last = await list("page=104");
      assert.equal(first.catalog.total, 2502);
      assert.equal(first.catalog.missingFront, 2500);
      assert.equal(first.catalog.ownGowns, 2500);
      assert.equal(first.catalog.ownReady, 0);
      assert.equal(first.catalog.hasSlot, false);
      assert.equal(first.catalog.samples.length, 2);
      assert.equal(first.dresses.length, 24);
      assert.equal(last.dresses.length, 6);
      const allIds = [...first.dresses, ...second.dresses].map((g) => g.id);
      assert.equal(new Set(allIds).size, 48);
      assert.equal((await list("search=literal%25_&page=0")).dresses[0].sku, "page_1");
      assert.equal(
        (
          await list(
            "page=0&search=PAGE_1&minPriceCents=100&maxPriceCents=100&silhouette=a-LINE&tryOnReadyOnly=false&shopId=" +
              venues[0].id,
          )
        ).catalog.total,
        1,
      );
      assert.equal((await list("page=0&tryOnReadyOnly=true")).catalog.total, 2);
      const hidden = (await request("/dresses?page=0&search=literal%25_", 200, owner.cookie)).data;
      assert.equal(hidden.catalog.total, 0);
      for (const sample of hidden.catalog.samples)
        assert.ok(firstSamples.some((g: { id: number }) => g.id === sample.id));
      await request("/dresses?page=0.2", 400, other.cookie);
      await request("/dresses?page=-1", 400, other.cookie);
      await request("/dresses?page=1&tryOnReadyOnly=invalid", 400, other.cookie);
    } finally {
      await mem.query("delete from dresses where organization_id=$1 and left(sku,5)='page_'", [tenant]);
    }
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
  await request("/org/billing/checkout", 503, owner.cookie, { product: "credit_pack" });
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_syntheticshop";
  await t.test("Checkout and portal bind each offer to the admin's own Stripe customer", async (ctx) => {
    const { requireStripe, STRIPE_PRICES } = await import("../lib/stripe.js");
    const stripe = requireStripe();
    ctx.mock.method(stripe.prices, "retrieve", async (id: string) => ({
      id,
      active: true,
      livemode: true,
      billing_scheme: "per_unit",
      currency: "usd",
      unit_amount: id === STRIPE_PRICES.starter ? 14900 : id === STRIPE_PRICES.growth ? 39900 : 4900,
      type: id === STRIPE_PRICES.credit_pack ? "one_time" : "recurring",
      recurring:
        id === STRIPE_PRICES.credit_pack
          ? null
          : { interval: "month", interval_count: 1, usage_type: "licensed" },
    }));
    let customerCount = 0;
    ctx.mock.method(stripe.customers, "create", async (params: Stripe.CustomerCreateParams) => {
      customerCount++;
      assert.equal(params.metadata && params.metadata.bridalOrg, String(org.organization.id));
      assert.equal(params.email, workEmail);
      return { id: "cus_simulated" };
    });
    ctx.mock.method(stripe.checkout.sessions, "list", async () => ({ data: [] }));
    ctx.mock.method(stripe.subscriptions, "list", async () => ({ data: [] }));
    const checkouts: Stripe.Checkout.SessionCreateParams[] = [];
    ctx.mock.method(
      stripe.checkout.sessions,
      "create",
      async (params: Stripe.Checkout.SessionCreateParams) => {
        checkouts.push(params);
        return {
          url: "https://checkout.stripe.com/fixture",
          customer: params.customer,
          mode: params.mode,
          currency: "usd",
          amount_total:
            params.metadata?.bridalProduct === "starter"
              ? 14900
              : params.metadata?.bridalProduct === "growth"
                ? 39900
                : 4900,
        };
      },
    );
    ctx.mock.method(
      stripe.billingPortal.sessions,
      "create",
      async (params: Stripe.BillingPortal.SessionCreateParams) => {
        assert.equal(params.customer, "cus_simulated");
        assert.equal(params.return_url, origin + "/dashboard");
        return { url: "https://billing.stripe.com/fixture" };
      },
    );
    const endpoint = "/org/billing/checkout";
    await request(endpoint, 400, owner.cookie, { product: ["starter"] });
    await request(endpoint, 403, owner.cookie, { product: "starter" }, "https://cross-site.invalid");
    await request(endpoint, 401, "", { product: "starter" });
    for (const product of ["starter", "growth", "credit_pack"] as const) {
      const response = await request(endpoint, 200, owner.cookie, { product, customer: "cus_spoof" });
      assert.equal(response.data.url, "https://checkout.stripe.com/fixture");
      const session = checkouts.at(-1)!;
      assert.equal(session.mode, product === "credit_pack" ? "payment" : "subscription");
      assert.equal(session.customer, "cus_simulated");
      assert.deepEqual(session.line_items, [{ price: STRIPE_PRICES[product], quantity: 1 }]);
      assert.equal(session.automatic_tax?.enabled, false);
      assert.equal(session.success_url, origin + "/dashboard?billing=success");
      assert.equal(session.cancel_url, origin + "/dashboard?billing=cancel");
      assert.equal(session.metadata?.bridalPrice, STRIPE_PRICES[product]);
      assert.equal(session.metadata?.bridalOrg, String(org.organization.id));
      assert.equal(
        session.subscription_data?.metadata?.bridalProduct,
        product === "credit_pack" ? undefined : product,
      );
    }
    const portal = await request("/org/billing/portal", 200, owner.cookie, { customer: "cus_spoof" });
    assert.equal(portal.data.url, "https://billing.stripe.com/fixture");
    assert.equal(customerCount, 1);
    assert.equal(checkouts.length, 3);
  });
  // Exercise signed delivery, replay and the unique ledger index against the same customer.
  const payload = JSON.stringify({
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_example",
        customer: "cus_simulated",
        mode: "payment",
        payment_status: "paid",
        currency: "usd",
        amount_total: 4900,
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

  await t.test(
    "pack credits survive renewal, delivery retries, failed payment, plan change and cancellation",
    async () => {
      const send = async (type: string, object: object) => {
        const payload = JSON.stringify({ type, data: { object } });
        const sig = Stripe.webhooks.generateTestHeaderString({
          payload,
          secret: process.env.STRIPE_WEBHOOK_SECRET!,
        });
        const reply = await realFetch(base + "/billing/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "stripe-signature": sig,
          },
          body: payload,
        });
        assert.equal(reply.status, 200);
      };
      const id = org.organization.id;
      const meta = {
        application: "glimpse-bridal",
        bridalOrg: String(id),
        bridalProduct: "starter",
      };
      const invoice = (invoiceId: string, end: number, price: string) => ({
        id: invoiceId,
        customer: "cus_simulated",
        subscription: "sub_fixture",
        status: "paid",
        billing_reason: "subscription_cycle",
        subscription_details: { metadata: meta },
        lines: {
          data: [
            {
              type: "subscription",
              proration: false,
              price: { id: price },
              period: { end },
            },
          ],
        },
      });
      const status = async () => (await request("/org", 200, owner.cookie)).data.organization;
      const starter = invoice("in_initial", 2000000000, "price_starter");
      await send("invoice.payment_failed", starter);
      assert.equal((await status()).creditsBalance, 15);
      await send("invoice.paid", starter);
      await send("invoice.paid", starter);
      assert.equal((await status()).creditsBalance, 35);
      assert.equal((await status()).packCredits, 10);
      await request("/org/billing/checkout", 409, owner.cookie, { product: "growth" });
      const modern = {
        id: "in_second",
        customer: "cus_simulated",
        status: "paid",
        billing_reason: "subscription_cycle",
        parent: {
          type: "subscription_details",
          subscription_details: { subscription: "sub_fixture", metadata: meta },
        },
        lines: {
          data: [
            {
              parent: {
                type: "subscription_item_details",
                subscription_item_details: { subscription: "sub_fixture", proration: false },
              },
              pricing: { type: "price_details", price_details: { price: "price_growth" } },
              period: { end: 2001000000 },
            },
          ],
        },
      };
      await send("invoice.paid", modern);
      await send("invoice.paid", modern);
      await send("invoice.paid", starter);
      assert.equal((await status()).creditsBalance, 110);
      await send("customer.subscription.deleted", {
        id: "sub_fixture",
        customer: "cus_simulated",
        metadata: meta,
      });
      await send("invoice.paid", invoice("in_late", 2002000000, "price_growth"));
      assert.equal((await status()).plan, "none");
      assert.equal((await status()).creditsBalance, 110);
    },
  );
  await t.test(
    "pool disconnect, shared limits, concurrent claims, interrupted jobs and single settlement",
    async () => {
      const { claimJob, reserveOutput, finishJob, runClaim, LostLease, FittingRejected } =
        await import("../lib/fittingQueue.js");
      const { rateLimit } = await import("../lib/rateLimit.js");
      const { refundCreditsForSession } = await import("../lib/credits.js");
      assert.ok(pool.listenerCount("error") > 0);
      pool.emit("error", new Error("fixture idle disconnect"));
      assert.equal(
        (await Promise.all(Array.from({ length: 10 }, () => rateLimit("test-shared", 3, 60000)))).filter(
          Boolean,
        ).length,
        3,
      );
      const id = org.organization.id;
      const b = (await request("/lookbooks", 201, owner.cookie, look)).data;
      const insert = async (n: number, cost = 1) => {
        await mem.query(
          `with sessions as (
        insert into couple_sessions(venue_id,status,couple_email,share_token,credits_charged)
        select $1,'processing','fixture@example.invalid',md5(random()::text),$6 from generate_series(1,$2) returning id),
        c as (insert into consent_records(session_id,lookbook_id,subject_email,affirmative,retention_expires_at)
              select id,$3,'fixture@example.invalid',true,now()+interval '1 day' from sessions)
        insert into fitting_jobs(session_id,org_id,dress_id) select id,$4,$5 from sessions`,
          [look.shopId, n, b.id, id, dress.data.id, cost],
        );
      };
      await mem.query("update organizations set plan='admin' where id=$1", [id]);
      try {
        assert.equal((await request("/org", 200, owner.cookie)).data.organization.plan, "admin");
        await request("/org/billing/checkout", 409, owner.cookie, { product: "credit_pack" });
      } finally {
        await mem.query("update organizations set plan='none' where id=$1", [id]);
      }
      await insert(1, 0);
      const free = (await claimJob())!;
      const before = (await request("/org", 200, owner.cookie)).data.organization;
      assert.equal(await refundCreditsForSession(free.session_id, "Fitting withdrawn", free.lease_id), true);
      assert.equal(await refundCreditsForSession(free.session_id, "Duplicate", free.lease_id), false);
      assert.deepEqual((await request("/org", 200, owner.cookie)).data.organization, before);
      const zeroSettlement = await mem.query(
        "select s.status, t.delta from couple_sessions s join credit_transactions t on s.id=t.session_id where s.id=$1 and t.reason='session_refund'",
        [free.session_id],
      );
      assert.deepEqual(zeroSettlement.rows, [{ status: "failed", delta: 0 }]);
      for (const size of [3, 10, 25]) {
        await insert(size);
        const jobs = (await Promise.all(Array.from({ length: size + 1 }, () => claimJob()))).filter(Boolean);
        assert.equal(jobs.length, size);
        assert.equal(new Set(jobs.map((j) => j!.session_id)).size, size);
        for (const job of jobs) {
          const result = {
            objectKey: "/objects/uploads/" + job!.session_id + ".jpg",
            model: "fixture",
            attempts: 1,
            report: {},
          };
          await reserveOutput(job!, result.objectKey);
          await finishJob(job!, result);
          await assert.rejects(finishJob(job!, result), LostLease);
          assert.equal(await refundCreditsForSession(job!.session_id, "Duplicate", job!.lease_id), false);
        }
      }
      await insert(1);
      const lost = (await claimJob())!;
      await mem.query(
        "update fitting_jobs set lease_until=now()-interval '1 second',pack_debit=true where session_id=$1",
        [lost.session_id],
      );
      const fresh = (await claimJob())!;
      assert.equal(fresh.session_id, lost.session_id);
      assert.notEqual(fresh.lease_id, lost.lease_id);
      await assert.rejects(reserveOutput(lost, "stale"), LostLease);
      await runClaim(fresh, async () => {
        throw new Error("temporary provider failure");
      });
      assert.equal(await claimJob(), undefined);
      await mem.query("update fitting_jobs set due_at=now() where session_id=$1", [lost.session_id]);
      const last = (await claimJob())!;
      await runClaim(last, async () => {
        throw new FittingRejected("Fixture quality");
      });
      assert.equal(await refundCreditsForSession(last.session_id, "Duplicate", last.lease_id), false);
      const balance = (await request("/org", 200, owner.cookie)).data.organization;
      assert.equal(balance.packCredits, 11);
      assert.equal(balance.creditsBalance, 111);
      await insert(1);
      const hung = (await claimJob())!;
      await runClaim(hung, () => new Promise(() => {}), 5);
      assert.equal(await refundCreditsForSession(hung.session_id, "Late", hung.lease_id), false);
      await assert.rejects(reserveOutput(hung, "/objects/uploads/late.jpg"), LostLease);
      const { data: ops } = await request("/readyz?scope=operations", 503);
      assert.equal(ops.checks.refunds, "ok");
      assert.equal(ops.checks.renders, "degraded");
      assert.equal(ops.checks.leases, "ok");
      assert.equal(ops.checks.erasure, "ok");
      assert.equal((await mem.query("select from storage_cleanup")).rows.length, 0);
      assert.equal((await mem.query("select from fitting_jobs where state='delivered'")).rows.length, 38);
      await insert(1);
      const running = (await claimJob())!;
      const sessionKey = (
        await mem.query<{ share_token: string }>("select share_token from couple_sessions where id=$1", [
          running.session_id,
        ])
      ).rows[0]!.share_token;
      const uri = "/try/looks/" + sessionKey + "/forget";
      await request(uri, 200, "", {});
      await request(uri, 200, "", {});
      await assert.rejects(reserveOutput(running, "/objects/uploads/revoked.jpg"), LostLease);
      assert.equal(
        (
          await mem.query("select from credit_transactions where reason='session_refund' and session_id=$1", [
            running.session_id,
          ])
        ).rows.length,
        1,
      );
      await request("/sessions/by-token/" + sessionKey, 404);

      const existing = (
        await mem.query<{ share_token: string; object_key: string; session_id: number }>(
          "select s.share_token,a.object_key,a.session_id from couple_sessions s join generated_assets a on s.id=a.session_id join fitting_jobs j on j.session_id=s.id where j.state='delivered' limit 1",
        )
      ).rows[0]!;
      const { ObjectStorageService } = await import("../lib/objectStorage.js");
      let offline = true;
      const deletion = t.mock.method(ObjectStorageService.prototype, "deleteObjectEntity", async () => {
        if (offline) throw new Error("Simulated storage outage");
      });
      const remove = "/try/looks/" + existing.share_token + "/forget";
      await request("/sessions/by-token/" + existing.share_token, 200);
      await request(remove, 502, "", {});
      await request("/sessions/by-token/" + existing.share_token, 404);
      await request("/storage" + existing.object_key + "?shareToken=" + existing.share_token, 403);
      await request("/storage" + existing.object_key, 403, owner.cookie);
      assert.equal(
        (
          await mem.query(
            "select from consent_records where session_id=$1 and revoked_at is not null and purged_at is null",
            [existing.session_id],
          )
        ).rows.length,
        1,
      );
      offline = false;
      await request(remove, 200, "", {});
      deletion.mock.restore();
      assert.equal(
        (
          await mem.query("select from consent_records where session_id=$1 and purged_at is not null", [
            existing.session_id,
          ])
        ).rows.length,
        1,
      );
      assert.equal(
        (
          await mem.query("select from credit_transactions where reason='session_refund' and session_id=$1", [
            existing.session_id,
          ])
        ).rows.length,
        0,
      );
    },
  );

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
  const ownerLogin = {
    email: first.email,
    password: "long unique password example",
  };
  const registration = { ...ownerLogin, shopName: "New independent boutique" };
  await request("/shop/register", 403, "", registration, "https://untrusted.invalid");
  await request("/shop/register", 400, "", {
    ...registration,
    password: "too short",
  });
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
        const response = await realFetch(base + route, {
          headers: { cookie: joined.cookie, origin },
        });
        assert.equal(response.status, 200);
        const metadata = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
        assert.equal(response.headers.get("content-type"), "image/" + metadata.format);
        assert.ok(metadata.width! >= 500 && metadata.height! >= 1000);
        dressIds.push(sample.id);
      }
      const { data: demo } = await request("/lookbooks", 201, joined.cookie, {
        ...look,
        shopId,
        dressIds,
      });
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
      await request("/retail/shop", 200, joined.cookie, {
        ...toggle,
        status: "discontinued",
      });
      assert.equal((await request("/try/" + demo.token, 200)).data.dresses.length, 1);
      await request("/retail/shop", 200, joined.cookie, {
        ...toggle,
        status: "special_order",
      });
      assert.equal((await request("/try/" + demo.token, 200)).data.dresses.length, 2);
    },
  );
  assert.equal((await request("/shop/session", 200, joined.cookie)).data.email, workEmail);
  await request("/shop/register", 409, "", {
    ...registration,
    email: workEmail,
  });
  assert.equal((await mem.query("SELECT * FROM organizations")).rows.length, 3);
  const rows = (
    await mem.query<{ password_hash: string; recovery_hash: string }>(
      "SELECT password_hash, recovery_hash FROM owner_credentials",
    )
  ).rows;
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].password_hash.includes(ownerLogin.password));
  assert.ok(!rows[0].recovery_hash.includes(joined.data.recoveryKey));
  await request("/shop/login", 401, "", {
    ...ownerLogin,
    password: "incorrect",
  });
  const login = await request("/shop/login", 204, "", ownerLogin);
  const reset = {
    email: workEmail,
    password: "another unique long password",
    recoveryKey: joined.data.recoveryKey,
  };
  await request("/shop/recover", 401, "", {
    ...reset,
    recoveryKey: "a".repeat(32),
  });
  const recovered = await request("/shop/recover", 200, "", reset);
  assert.notEqual(recovered.data.recoveryKey, reset.recoveryKey);
  await request("/shop/recover", 401, "", reset);
  await request("/shop/session", 401, login.cookie);
  await request("/shop/session", 401, joined.cookie);
  await request("/shop/login", 401, "", ownerLogin);
  await request("/org", 200, recovered.cookie);
  await request("/shop/logout", 204, recovered.cookie, {});
  await request("/org", 401, recovered.cookie);
  const open = await request("/shop/login", 204, "", {
    email: workEmail,
    password: reset.password,
  });
  assert.equal((await request("/org", 200, open.cookie)).data.organization.id, profile.organization.id);
  await t.test("new locations do not duplicate samples and the rollout can be paused", async () => {
    const newLocation = {
      name: "Additional Boutique",
      slug: "additional-boutique",
      ownerEmail: workEmail,
    };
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
    await request("/venues", 201, paused.cookie, {
      ...newLocation,
      slug: "paused-boutique",
    });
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
    const pausedShop = await mem.query<{
      sku: string;
      coverage: string;
      object_key: string;
    }>(`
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
  await t.test("account deletion requires the password and removes only the current shop", async () => {
    const close = { password: reset.password, confirmation: "DELETE" };
    await request("/shop/delete", 403, open.cookie, {
      ...close,
      password: "incorrect",
    });
    await request("/shop/delete", 400, open.cookie, {
      ...close,
      confirmation: "",
    });
    await request("/shop/delete", 204, open.cookie, close);
    await request("/org", 401, open.cookie);
    assert.equal(
      (await mem.query("select from organizations where id=$1", [org.organization.id])).rows.length,
      1,
    );
    assert.equal(
      (await mem.query("select from organizations where id=$1", [profile.organization.id])).rows.length,
      0,
    );
    assert.equal(
      (await mem.query("select from dresses where organization_id=$1", [profile.organization.id])).rows
        .length,
      0,
    );
  });
  process.env.SHOP_AUTH_PROVIDER = "email";
  process.env.RESEND_API_KEY = "re_fixture";
  process.env.EMAIL_FROM = "studio@example.invalid";
  await request("/org", 401, open.cookie);
  await mem.exec("RESET ROLE");
  assert.equal((await mem.query("SELECT * FROM public.organizations")).rows.length, 0);
});

test("old shop links keep signup and invitation paths on the canonical host", async (t) => {
  const { default: app } = await import("../app.js");
  const { request } = await import("node:http");
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const legacy = "workspaceapi-server-production-2f95fc64.up.railway.app";
  const canonical = "www.glimpsebridal.com";
  const port = addr.port;
  async function visit(host: string, path: string, method = "GET", forwarded = "unrelated.invalid") {
    const req = request({
      host: "127.0.0.1",
      port,
      method,
      path,
      headers: { host, "x-forwarded-host": forwarded, origin: "https://" + host },
    });
    const response: Promise<import("node:http").IncomingMessage[]> = once(req, "response");
    req.end();
    const [res] = await response;
    res.resume();
    return res;
  }
  for (const host of ["glimpsebridal.com", legacy]) {
    for (const path of [
      "/",
      "/create-venue?source=store%20link",
      "/login",
      "/catalog",
      "/demo",
      "/bride-guide",
      "/try/syntheticfixture?utm_source=boutique%20qr",
      "/vote?x=1",
      "/index.html",
      "//somewhere.invalid/",
    ]) {
      const res = await visit(host, path);
      assert.equal(res.statusCode, 308, host + path);
      assert.equal(res.headers.location, "https://" + canonical + path);
      assert.match(res.headers["cache-control"] ?? "", /no-store/);
    }
  }
  assert.equal((await visit(legacy + ":443", "/login", "HEAD")).statusCode, 308);
  for (const host of [canonical, "preview.up.railway.app", legacy + ".invalid"]) {
    assert.equal((await visit(host, "/create-venue", "GET", legacy)).headers.location, undefined);
  }
  // A page redirect must never forward a form submission or change API behavior.
  assert.equal((await visit(legacy, "/api/healthz")).statusCode, 200);
  assert.equal((await visit(legacy, "/api/shop/register", "POST")).headers.location, undefined);
});
