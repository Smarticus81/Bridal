import type Stripe from "stripe";
import { logger } from "./logger.js";
import { offerCents } from "./bridalBilling.js";
import type { BillingProduct } from "./stripe.js";

type Prices = Record<BillingProduct, string>;
const readOptions = { timeout: 4500, maxNetworkRetries: 0 };

export function matchesOffer(product: BillingProduct, price: Stripe.Price, live: boolean) {
  if (
    !price.active ||
    price.livemode !== live ||
    price.currency !== "usd" ||
    price.unit_amount !== offerCents[product] ||
    price.billing_scheme !== "per_unit" ||
    price.transform_quantity
  )
    return false;
  if (product === "credit_pack") return price.type === "one_time" && !price.recurring;
  return (
    price.type === "recurring" &&
    price.recurring?.interval === "month" &&
    price.recurring.interval_count === 1 &&
    price.recurring.usage_type === "licensed"
  );
}

export function matchesPortal(config: Stripe.BillingPortal.Configuration, prices: Prices, live: boolean) {
  const update = config.features.subscription_update;
  const products = update.products ?? [];
  const allowed = new Set([prices.starter, prices.growth]);
  const offered = new Set(products.flatMap((p) => p.prices));
  return (
    config.active &&
    config.livemode === live &&
    config.features.subscription_cancel.enabled &&
    config.features.payment_method_update.enabled &&
    update.enabled &&
    update.default_allowed_updates.includes("price") &&
    !update.default_allowed_updates.includes("quantity") &&
    update.proration_behavior === "none" &&
    offered.size === 2 &&
    [...offered].every((id) => allowed.has(id))
  );
}

// A Checkout-only key cannot read the catalog. Stripe Price IDs have
// immutable amounts and recurrence. Pin only the offers reviewed for this
// merchant. The actual session total is checked before returning any URL.
export const approvedLiveOffers = {
  starter: "price_1Tkbd6KCLfkT6EM1RzVj5Z7C",
  growth: "price_1TkbdjKCLfkT6EM1ZFoziUvV",
  credit_pack: "price_1TkbfvKCLfkT6EM1ZpPyhknz",
  portal: "bpc_1UeS2sKCLfkT6EM1uXwaJDwK",
} as const;

export function permissionDenied(error: unknown) {
  return (error as { statusCode?: number } | null)?.statusCode === 403;
}
export function matchesCheckout(session: Stripe.Checkout.Session, product: BillingProduct, customer: string) {
  return (
    session.customer === customer &&
    session.mode === (product === "credit_pack" ? "payment" : "subscription") &&
    (session.currency_conversion?.source_currency ?? session.currency) === "usd" &&
    (session.currency_conversion?.amount_total ?? session.amount_total) === offerCents[product]
  );
}

// The operational monitor runs independently of routing health. Coalesce
// concurrent requests so a public health check can't flood the Stripe API.
export function offerMonitor(
  stripe: Stripe,
  prices: Prices,
  portalId: string | undefined,
  live: boolean,
  now = Date.now,
) {
  const cached = new Map<string, { expires: number; value: Promise<boolean> }>();
  function check(name: string, run: () => Promise<boolean>, approved = false): Promise<boolean> {
    const entry = cached.get(name);
    if (entry && entry.expires > now()) return entry.value;
    const value = run().catch(async (err: unknown) => {
      if (live && approved && permissionDenied(err)) {
        // Exercise the actual Checkout permission without reading any customer
        // records, creating payable links or granting catalog-wide access.
        logger.info({offer:name}, "Restricted Stripe read, validating the approved offer through Checkout");
        return check("checkout", async () => {
          await stripe.checkout.sessions.list(
            { limit: 1, created: { gt: Math.floor(Date.now() / 1000) + 300 } },
            readOptions,
          );
          return true;
        });
      }
      const status = (err as { statusCode?: number } | null)?.statusCode;
      logger.warn(
        { offer: name, status: typeof status === "number" ? status : undefined },
        "Stripe lookup failed",
      );
      return false;
    });
    const next = { expires: now() + 300_000, value };
    cached.set(name, next);
    void value.then((ok) => {
      if (!ok) {
        logger.warn({offer:name}, "Stripe offer unavailable");
        next.expires = now() + 30_000;
      }
    });
    return value;
  }
  function price(product: BillingProduct) {
    return check(
      product,
      async () => {
        const p = await stripe.prices.retrieve(prices[product], {}, readOptions);
        return matchesOffer(product, p, live);
      },
      prices[product] === approvedLiveOffers[product],
    );
  }
  function portal() {
    return check(
      "portal",
      async () => {
        const configs = stripe.billingPortal.configurations;
        const config = portalId
          ? await configs.retrieve(
              portalId,
              { expand: ["features.subscription_update.products"] },
              readOptions,
            )
          : (
              await configs.list(
                {
                  active: true,
                  is_default: true,
                  limit: 1,
                  expand: ["data.features.subscription_update.products"],
                },
                readOptions,
              )
            ).data[0];
        return Boolean(config && matchesPortal(config, prices, live));
      },
      portalId === approvedLiveOffers.portal &&
        prices.starter === approvedLiveOffers.starter &&
        prices.growth === approvedLiveOffers.growth,
    );
  }
  async function ready() {
    return (await Promise.all([price("starter"), price("growth"), price("credit_pack"), portal()])).every(
      Boolean,
    );
  }
  return { price, portal, ready };
}
