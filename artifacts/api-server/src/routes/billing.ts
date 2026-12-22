import { matchesCheckout } from "../lib/stripeOffers.js";
import { Router, type IRouter, type Request, type Response } from "express";
import { Webhook } from "svix";
import Stripe from "stripe";
import { prepareCheckout } from "../lib/checkoutGuard.js";
import { bridalMetadata, bridalBillingAction } from "../lib/bridalBilling.js";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  db,
  organizationsTable,
  venuesTable,
  creditTransactionsTable,
  STARTER_MONTHLY_CREDITS,
  GROWTH_MONTHLY_CREDITS,
  CREDIT_PACK_AMOUNT,
  type Organization,
} from "@workspace/db";
import {
  requireStripe,
  offers,
  isStripeConfigured,
  STRIPE_PRICES,
  getAppBaseUrl,
  type BillingProduct,
} from "../lib/stripe.js";
import {
  requireOrg,
  requireOwnerMutationOrigin,
  ensureOrganizationByClerkId,
  fetchClerkUserEmail,
} from "../lib/orgAuth.js";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();

/* ————— Org summary (dashboard) ————— */

// GET /org — the caller's organization: plan, credits, and its venues.
router.get("/org", async (req, res): Promise<void> => {
  const ctx = await requireOrg(req, res);
  if (!ctx) return;

  const venues = await db
    .select({
      id: venuesTable.id,
      name: venuesTable.name,
      slug: venuesTable.slug,
      tagline: venuesTable.tagline,
      createdAt: venuesTable.createdAt,
    })
    .from(venuesTable)
    .where(eq(venuesTable.organizationId, ctx.org.id))
    .orderBy(venuesTable.createdAt);

  res.json({
    organization: {
      id: ctx.org.id,
      name: ctx.org.name,
      plan: ctx.org.plan,
      creditsBalance: ctx.org.creditsBalance,
      packCredits:ctx.org.packCredits,
      billingPeriodEnd: ctx.org.billingPeriodEnd,
      clerkOrgId: ctx.org.clerkOrgId,
      role: ctx.orgRole,
      billingConfigured: isStripeConfigured(),
    },
    venues,
  });
});

// GET /org/credit-history — recent ledger rows for the caller's organization.
router.get("/org/credit-history", async (req, res): Promise<void> => {
  const ctx = await requireOrg(req, res);
  if (!ctx) return;

  const rows = await db
    .select({
      id: creditTransactionsTable.id,
      delta: creditTransactionsTable.delta,
      reason: creditTransactionsTable.reason,
      venueId: creditTransactionsTable.venueId,
      sessionId: creditTransactionsTable.sessionId,
      createdAt: creditTransactionsTable.createdAt,
    })
    .from(creditTransactionsTable)
    .where(eq(creditTransactionsTable.organizationId, ctx.org.id))
    .orderBy(desc(creditTransactionsTable.createdAt))
    .limit(50);

  res.json({ transactions: rows });
});

/* ————— Stripe billing (organization-scoped) ————— */

async function ensureStripeCustomer(org: Organization, clerkUserId: string | null, verifiedEmail?: string): Promise<string> {
  const stripe = requireStripe();
  if (org.stripeCustomerId) return org.stripeCustomerId;

  // Only hit Clerk for the billing email on first-time customer creation.
  const billingEmail = clerkUserId ? await fetchClerkUserEmail(clerkUserId) : verifiedEmail;
  const customer = await stripe.customers.create({
    email: billingEmail ?? undefined,
    name: org.name,
    metadata: { application: "glimpse-bridal", bridalOrg: String(org.id) },
  }, { idempotencyKey: `glimpse-bridal-customer-${org.clerkOrgId}` });

  await db
    .update(organizationsTable)
    .set({ stripeCustomerId: customer.id })
    .where(eq(organizationsTable.id, org.id));

  return customer.id;
}

// POST /org/billing/checkout — start Stripe Checkout for the caller's org.
router.post("/org/billing/checkout", async (req, res): Promise<void> => {
  if (!requireOwnerMutationOrigin(req, res)) return;
  const ctx = await requireOrg(req, res);
  if (!ctx) return;
  if (ctx.orgRole !== "org:admin") {
    res.status(403).json({ error: "Only a shop administrator can manage billing." });
    return;
  }
  if (ctx.org.plan === "admin") {
    res.status(409).json({ error: "This admin shop already has unlimited try-ons." });
    return;
  }
  if (!isStripeConfigured()) {
    res.status(503).json({ error: "Billing is not configured on this server." });
    return;
  }

  const product = req.body?.product as BillingProduct;
  if (typeof product !== "string" || !Object.hasOwn(STRIPE_PRICES, product)) {
    res.status(400).json({ error: "product must be starter, growth, or credit_pack" });
    return;
  }

  if (product !== "credit_pack" && ctx.org.stripeSubscriptionId) {
    res.status(409).json({ error: "Your boutique already has a subscription. Use Manage billing to change it." });
    return;
  }
  const priceId = STRIPE_PRICES[product];
  if (!priceId) {
    res.status(503).json({ error: "Price not configured for this product" });
    return;
  }

  try {
    if (!(await offers?.price(product))) {
      res.status(503).json({ error: "We couldn’t verify this price. Try again shortly." });
      return;
    }
    const stripe = requireStripe();
    const customerId = await ensureStripeCustomer(ctx.org, ctx.clerkUserId, ctx.verifiedEmail);
    const base = getAppBaseUrl();

    const isSubscription = product === "starter" || product === "growth";
    const next = await prepareCheckout(stripe, customerId, ctx.org.id, product, priceId, async (sub) => {
      const [receipt] = await db.select({ id: creditTransactionsTable.id }).from(creditTransactionsTable)
        .where(and(eq(creditTransactionsTable.organizationId, ctx.org.id),
          eq(creditTransactionsTable.stripeEventId, `bridal:cancel:${sub}`)));
      return Boolean(receipt);
    });
    if (next.kind === "subscribed") {
      res.status(409).json({ error: "A subscription is already active or pending. Open Manage billing to check it." });
      return;
    }
    if (next.kind === "resume") {
      res.json({ url: next.url });
      return;
    }
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      automatic_tax: { enabled: false },
      mode: isSubscription ? "subscription" : "payment",
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${base}/dashboard?billing=success`,
      cancel_url: `${base}/dashboard?billing=cancel`,
      metadata: { ...bridalMetadata(ctx.org.id, product), bridalPrice: priceId },
      subscription_data: isSubscription
        ? { metadata: bridalMetadata(ctx.org.id, product) }
        : undefined,
    }, { idempotencyKey: next.key });

    if (!matchesCheckout(session, product, customerId)) {
      await stripe.checkout.sessions.expire(session.id);
      throw new Error("Stripe checkout does not match the selected offer");
    }
    if (!session.url) {
      res.status(500).json({ error: "Failed to create checkout session" });
      return;
    }

    res.json({ url: session.url });
  } catch (err) {
    logger.error({ errorType: err instanceof Stripe.errors.StripeError ? err.type : "unknown", orgId: ctx.org.id, product }, "Stripe checkout failed");
    res.status(500).json({ error: "Could not start checkout" });
  }
});

// POST /org/billing/portal — open the Stripe customer portal for the org.
router.post("/org/billing/portal", async (req, res): Promise<void> => {
  if (!requireOwnerMutationOrigin(req, res)) return;
  const ctx = await requireOrg(req, res);
  if (!ctx) return;
  if (ctx.orgRole !== "org:admin") {
    res.status(403).json({ error: "Only a shop administrator can manage billing." });
    return;
  }
  if (!isStripeConfigured()) {
    res.status(503).json({ error: "Billing is not configured on this server." });
    return;
  }


  try {
    const stripe = requireStripe();
    const customerId = await ensureStripeCustomer(ctx.org, ctx.clerkUserId, ctx.verifiedEmail);
    const portal = await stripe.billingPortal.sessions.create({
      configuration: process.env.STRIPE_BILLING_PORTAL_CONFIGURATION || undefined,
      customer: customerId,
      return_url: `${getAppBaseUrl()}/dashboard`,
    });
    res.json({ url: portal.url });
  } catch (err) {
    logger.error({ errorType: err instanceof Stripe.errors.StripeError ? err.type : "unknown", orgId: ctx.org.id }, "Stripe portal failed");
    res.status(500).json({ error: "Could not open billing portal" });
  }
});

export async function handleStripeWebhook(req: Request, res: Response): Promise<void> {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    res.status(503).send("Webhook secret not configured");
    return;
  }

  const sig = req.headers["stripe-signature"];
  if (!sig || typeof sig !== "string") {
    res.status(400).send("Missing stripe-signature");
    return;
  }

  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(req.body as Buffer, sig, webhookSecret);
  } catch {
    logger.warn("Stripe webhook signature verification failed");
    res.status(400).send("Invalid signature");
    return;
  }

  try {
    const action = bridalBillingAction(event, STRIPE_PRICES);
    if (!action) {
      res.json({ received: true });
      return;
    }
    if (!process.env.DATABASE_URL) {
      res.status(503).send("Billing ledger temporarily unavailable");
      return;
    }

    if (event.created && Date.now()/1000 - event.created > 300) {
      await noteBillingIncident("delayed");
    }
    // Concurrent notifications for a boutique settle in one ledger transaction.
    await db.transaction(async tx => {
      const [org] = await tx.select().from(organizationsTable).where(and(
        eq(organizationsTable.id, action.organizationId),
        eq(organizationsTable.stripeCustomerId, action.customer),
      )).for("update");
      if (!org) throw new Error("Bridal billing customer mapping is unavailable");

      if (action.kind === "cancel") {
        await tx.insert(creditTransactionsTable).values({
          organizationId: org.id, delta: 0, reason: "subscription_canceled",
          stripeEventId: `bridal:cancel:${action.subscription}`,
        }).onConflictDoNothing();
        if (org.stripeSubscriptionId === action.subscription) {
          await tx.update(organizationsTable)
            .set({ plan: "none", stripeSubscriptionId: null, billingPeriodEnd: null })
            .where(eq(organizationsTable.id, org.id));
        }
        return;
      }

      if (action.kind === "renewal") {
        const [canceled] = await tx.select({ id: creditTransactionsTable.id })
          .from(creditTransactionsTable)
          .where(eq(creditTransactionsTable.stripeEventId, `bridal:cancel:${action.subscription}`));
        if (canceled) return;
        if (org.stripeSubscriptionId && org.stripeSubscriptionId !== action.subscription) {
          throw new Error("Conflicting Bridal subscriptions");
        }
        if (org.billingPeriodEnd && org.billingPeriodEnd >= action.periodEnd) return;
      }

      // Spend the expiring monthly allowance first. Packs survive renewal,
      // except for the portion that immediately settles an overdrawn balance.
      const packCredits = action.kind === "pack"
        ? org.packCredits + Math.max(0, CREDIT_PACK_AMOUNT + Math.min(0, org.creditsBalance))
        : org.packCredits;
      const nextBalance = action.kind === "pack"
        ? org.creditsBalance + CREDIT_PACK_AMOUNT
        : packCredits + Math.min(0, org.creditsBalance) + (action.plan === "growth" ? GROWTH_MONTHLY_CREDITS : STARTER_MONTHLY_CREDITS);
      const entry = await tx.insert(creditTransactionsTable).values({
        organizationId: org.id,
        delta: nextBalance - org.creditsBalance,
        reason: action.kind === "pack" ? "pack_purchase" : "subscription_grant",
        stripeEventId: action.reference,
      }).onConflictDoNothing().returning({ id: creditTransactionsTable.id });
      if (!entry.length) return;

      const subscription = action.kind === "renewal"
        ? { plan: action.plan, stripeSubscriptionId: action.subscription, billingPeriodEnd: action.periodEnd }
        : {};
      await tx.update(organizationsTable).set({ ...subscription, packCredits, creditsBalance: nextBalance })
        .where(eq(organizationsTable.id, org.id));
    });
  } catch (err) {
    logger.error({ type: event.type }, "Stripe webhook handler error");
    await noteBillingIncident("failed");
    res.status(500).send("Webhook handler failed");
    return;
  }

  res.json({ received: true });
}

/* ————— Clerk webhook (organization sync only — billing is Stripe) ————— */

type ClerkWebhookEvent = {
  type: string;
  data: { id?: string; name?: string };
};

export async function handleClerkWebhook(req: Request, res: Response): Promise<void> {
  const secret = process.env.CLERK_WEBHOOK_SIGNING_SECRET;
  if (!secret) {
    res.status(503).send("Clerk webhook secret not configured");
    return;
  }

  const svixId = req.headers["svix-id"];
  const svixTimestamp = req.headers["svix-timestamp"];
  const svixSignature = req.headers["svix-signature"];
  if (
    typeof svixId !== "string" ||
    typeof svixTimestamp !== "string" ||
    typeof svixSignature !== "string"
  ) {
    res.status(400).send("Missing svix headers");
    return;
  }

  const payload = req.body instanceof Buffer ? req.body.toString("utf8") : "";
  let event: ClerkWebhookEvent;
  try {
    const webhook = new Webhook(secret);
    event = webhook.verify(payload, {
      "svix-id": svixId,
      "svix-timestamp": svixTimestamp,
      "svix-signature": svixSignature,
    }) as ClerkWebhookEvent;
  } catch (err) {
    logger.warn({ err }, "Clerk webhook signature verification failed");
    res.status(400).send("Invalid signature");
    return;
  }

  try {
    if (event.type === "organization.created" || event.type === "organization.updated") {
      const clerkOrgId = event.data.id;
      const name = event.data.name;
      if (clerkOrgId) {
        const org = await ensureOrganizationByClerkId(clerkOrgId, name);
        if (name && name !== org.name) {
          await db
            .update(organizationsTable)
            .set({ name })
            .where(eq(organizationsTable.id, org.id));
        }
      }
    }
  } catch (err) {
    logger.error({ err, type: event.type }, "Clerk webhook handler error");
    res.status(500).send("Webhook handler failed");
    return;
  }

  res.json({ received: true });
}

export default router;

async function noteBillingIncident(kind: "delayed" | "failed") {
  if (process.env.DATABASE_SCHEMA !== "aislework") return;
  logger.warn({ kind }, "Bridal webhook incident");
  await db.execute(sql`insert into service_incidents(kind) values(${kind})
    on conflict(kind) do update set last_seen=now()`)
    .catch(() => logger.error("Webhook incident recording unavailable"));
}
