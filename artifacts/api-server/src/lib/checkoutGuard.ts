import { permissionDenied, matchesCheckout } from "./stripeOffers.js";
import type Stripe from "stripe";
import type { BillingProduct } from "./stripe.js";

// Keep one payable checkout per shop and purchase type. The last session ID,
// shared by both tiers, is the same on every replica even across minute
// boundaries. A later intentional purchase gets a fresh Stripe request key.
export async function prepareCheckout(
  stripe: Stripe,
  customer: string,
  org: number,
  product: BillingProduct,
  price: string,
  canceled?: (subscription: string) => Promise<boolean>,
) {
  const mode = product === "credit_pack" ? "payment" : "subscription";
  const sessions = await stripe.checkout.sessions.list({
    customer,
    limit: 100,
  });
  const own = sessions.data.filter(
    (s) =>
      s.mode === mode && s.metadata?.application === "glimpse-bridal" && s.metadata.bridalOrg === String(org),
  );
  // Checkout sessions cannot remain open longer than a day. Never proceed
  // with an incomplete view of potentially payable sessions.
  if (sessions.has_more && sessions.data.at(-1)!.created >= Date.now() / 1000 - 86400) {
    throw new Error("Too many recent Checkout sessions");
  }
  let reuse: string | undefined;
  for (const session of own) {
    if (session.status !== "open") continue;
    if (
      !reuse &&
      session.url &&
      matchesCheckout(session, product, customer) &&
      session.metadata?.bridalPrice === price &&
      session.metadata.bridalProduct === product
    ) {
      reuse = session.url;
    } else {
      // If payment completed concurrently, expiration fails and the next
      // request rechecks the customer's subscription before creating one.
      await stripe.checkout.sessions.expire(session.id);
    }
  }
  if (mode === "subscription") {
    try {
      const subscriptions = await stripe.subscriptions.list({
        customer,
        status: "all",
        limit: 100,
      });
      if (
        subscriptions.data.some((s) => s.status !== "canceled" && s.status !== "incomplete_expired") ||
        subscriptions.has_more
      ) {
        return { kind: "subscribed" } as const;
      }
    } catch (error) {
      if (!permissionDenied(error) || !canceled) throw error;
      // An invoice can arrive after the customer returns. The shop already
      // has a local subscription guard. For the delivery gap, also require
      // signed cancellation receipts for every prior completed checkout.
      if (sessions.has_more) throw error;
      for (const session of own) {
        if (session.status !== "complete") continue;
        const sub =
          typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
        if (!sub || !(await canceled(sub))) return { kind: "subscribed" } as const;
      }
    }
  }
  if (reuse) return { kind: "resume", url: reuse } as const;
  return {
    kind: "create",
    key: `bridal:${customer}:${mode}:${own[0]?.id ?? "first"}`,
  } as const;
}
