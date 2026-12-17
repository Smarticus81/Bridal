import assert from "node:assert/strict";
import test from "node:test";
import type Stripe from "stripe";
import { prepareCheckout } from "./checkoutGuard.js";
import {
  matchesCheckout,
  approvedLiveOffers,
  matchesOffer,
  matchesPortal,
  offerMonitor,
} from "./stripeOffers.js";
import { offerCents, bridalMetadata } from "./bridalBilling.js";
const ids = { starter: "start", growth: "grow", credit_pack: "pack" };
const price = (product: keyof typeof ids) =>
  ({
    active: true,
    livemode: true,
    currency: "usd",
    unit_amount: offerCents[product],
    billing_scheme: "per_unit",
    type: product === "credit_pack" ? "one_time" : "recurring",
    recurring:
      product === "credit_pack" ? null : { interval: "month", interval_count: 1, usage_type: "licensed" },
  }) as Stripe.Price;
const portal = (prices: string[] = ["start", "grow"]) =>
  ({
    active: true,
    livemode: true,
    features: {
      subscription_cancel: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        proration_behavior: "none",
        products: [{ prices }],
      },
    },
  }) as unknown as Stripe.BillingPortal.Configuration;

test("each approved USD offer has the correct cadence, amount and account mode", () => {
  for (const p of Object.keys(ids) as Array<keyof typeof ids>) {
    assert.ok(matchesOffer(p, price(p), true));
    for (const diff of [{ active: false }, { unit_amount: 99 }, { currency: "eur" }, { livemode: false }]) {
      assert.equal(matchesOffer(p, { ...price(p), ...diff }, true), false);
    }
  }
  assert.equal(matchesOffer("credit_pack", { ...price("starter"), unit_amount: 4900 }, true), false);
  assert.ok(matchesPortal(portal(), ids, true));
  assert.equal(matchesPortal(portal(["start", "pack"]), ids, true), false);
  assert.equal(matchesPortal(portal(["start", "grow", "unrelated"]), ids, true), false);
});

test("concurrent readiness checks share provider calls and retry transient failures", async () => {
  let reads = 0,
    time = 0;
  const stripe = {
    prices: {
      retrieve: async (id: string) => {
        reads++;
        if (id === "start" && time === 0) throw Error("temporary");
        return price(id === "start" ? "starter" : id === "grow" ? "growth" : "credit_pack");
      },
    },
    billingPortal: { configurations: { retrieve: async () => portal() } },
  } as unknown as Stripe;
  const monitor = offerMonitor(stripe, ids, "portal", true, () => time);
  assert.deepEqual(await Promise.all([monitor.ready(), monitor.ready()]), [false, false]);
  assert.equal(reads, 3);
  time = 31_000;
  assert.ok(await monitor.ready());
  assert.equal(reads, 4);
});

test("cross-tab checkout, plan switching and delayed invoice notifications cannot duplicate subscriptions", async () => {
  let sessions: object[] = [];
  let subscriptions: object[] = [];
  const expired: string[] = [];
  const api = {
    checkout: {
      sessions: {
        list: async () => ({ data: sessions }),
        expire: async (id: string) => expired.push(id),
      },
    },
    subscriptions: { list: async () => ({ data: subscriptions }) },
  } as unknown as Stripe;
  const run = (p: keyof typeof ids) => prepareCheckout(api, "cus", 7, p, ids[p]);
  const first = await run("starter");
  assert.equal(first.kind, "create");
  assert.deepEqual(first, await run("growth"));
  const session = {
    id: "cs_1",
    customer: "cus",
    currency: "usd",
    amount_total: 14900,
    url: "checkout",
    mode: "subscription",
    status: "open",
    metadata: { ...bridalMetadata(7, "starter"), bridalPrice: "start" },
  };
  sessions = [session, { ...session, id: "other", metadata: { application: "elsewhere" } }];
  assert.deepEqual(await run("starter"), { kind: "resume", url: "checkout" });
  assert.notDeepEqual(first, await run("growth"));
  assert.deepEqual(expired, ["cs_1"]);
  sessions = [{ ...session, status: "complete" }];
  subscriptions = [{ status: "active" }];
  assert.equal((await run("growth")).kind, "subscribed");
  assert.equal((await run("credit_pack")).kind, "create");
  subscriptions = [{ status: "canceled" }];
  assert.equal((await run("growth")).kind, "create");
});

test("a new pack after payment has a different key and a checkout retry resumes the unpaid pack", async () => {
  const sessions: object[] = [];
  const api = {
    checkout: { sessions: { list: async () => ({ data: sessions }) } },
  } as unknown as Stripe;
  const run = () => prepareCheckout(api, "cus", 7, "credit_pack", ids.credit_pack);
  const first = await run();
  const pack = {
    mode: "payment",
    id: "cs2",
    customer: "cus",
    currency: "usd",
    amount_total: 4900,
    status: "open",
    url: "pay",
    metadata: {
      ...bridalMetadata(7, "credit_pack"),
      bridalPrice: ids.credit_pack,
    },
  };
  sessions.push(pack);
  assert.deepEqual(await run(), { kind: "resume", url: "pay" });
  pack.status = "complete";
  assert.notDeepEqual(first, await run());
});

test("limited keys require pinned offers and working Checkout. Wrong IDs and authentication failures stay blocked", async () => {
  let statusCode = 403;
  const denied = async () => {
    throw { statusCode };
  };
  let requests = 0;
  const api = {
    prices: { retrieve: denied },
    billingPortal: { configurations: { retrieve: denied } },
    checkout: {
      sessions: {
        list: async () => {
          requests++;
          return { data: [] };
        },
      },
    },
  } as unknown as Stripe;
  const offers = approvedLiveOffers;
  const ready = (prices: typeof ids = offers, portal: string = offers.portal) =>
    offerMonitor(api, prices, portal, true).ready();
  assert.equal(await ready(), true);
  assert.equal(requests, 1);
  assert.equal(await ready({ ...offers, credit_pack: "wrong" }), false);
  assert.equal(await ready(offers, "wrong"), false);
  statusCode = 401;
  assert.equal(await ready(), false);
  statusCode = 403;
  const none = { ...api, checkout: { sessions: { list: denied } } } as unknown as Stripe;
  assert.equal(await offerMonitor(none, offers, offers.portal, true).ready(), false);
});

test("a restricted key cannot start a second plan while an invoice is pending", async () => {
  const api = {
    checkout: {
      sessions: {
        list: async () => ({
          data: [
            {
              mode: "subscription",
              status: "complete",
              subscription: "sub_paid",
              metadata: bridalMetadata(1, "starter"),
            },
          ],
        }),
      },
    },
    subscriptions: {
      list: async () => {
        throw { statusCode: 403 };
      },
    },
  } as unknown as Stripe;
  const next = (receipt: string) =>
    prepareCheckout(api, "cus", 1, "starter", ids.starter, async (id) => id === receipt);
  assert.equal((await next("sub_other")).kind, "subscribed");
  assert.equal((await next("sub_paid")).kind, "create");
});
test("reject a hosted page for the wrong amount, mode, currency or customer before sharing its URL", () => {
  const checkout = { customer: "cus", mode: "payment", amount_total: 4900, currency: "usd" };
  for (const diff of [
    { customer: "other" },
    { mode: "subscription" },
    { amount_total: 5000 },
    { currency: "aud" },
  ]) {
    assert.equal(
      matchesCheckout({ ...checkout, ...diff } as Stripe.Checkout.Session, "credit_pack", "cus"),
      false,
    );
  }
});
