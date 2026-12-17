import type Stripe from "stripe";
import type { BillingProduct } from "./stripe.js";

export function bridalMetadata(organizationId: number, product: BillingProduct) {
  return {
    application: "glimpse-bridal",
    bridalOrg: String(organizationId),
    bridalProduct: product,
  };
}

function identity(metadata?: Stripe.Metadata | null) {
  if (metadata?.application !== "glimpse-bridal") return null;
  const organizationId = Number(metadata.bridalOrg);
  const product = metadata.bridalProduct;
  if (!Number.isSafeInteger(organizationId) || organizationId < 1) return null;
  if (product !== "credit_pack" && product !== "starter" && product !== "growth") return null;
  return { organizationId, product };
}

function id(object: string | { id: string } | null | undefined) {
  return typeof object === "string" ? object : object?.id;
}

// Stripe moved subscription metadata and line prices in 2025-03-31.basil.
// Stripe's SDK is pinned to Acacia. Normalize the newer wire format at this
// boundary so an endpoint upgrade cannot silently stop credit renewals.
type CurrentInvoice = {
  parent?: {
    type: string;
    subscription_details?: {
      metadata?: Stripe.Metadata;
      subscription?: string;
    };
  };
};
type CurrentLine = {
  parent?: {
    type: string;
    subscription_item_details?: { subscription?: string; proration?: boolean };
  };
  pricing?: { type: string; price_details?: { price?: string } };
};

export const offerCents = {
  starter: 14900,
  growth: 39900,
  credit_pack: 4900,
} as const;

function billedPlan(invoice: Stripe.Invoice, subscription: string, prices: Record<BillingProduct, string>) {
  for (const item of invoice.lines?.data ?? []) {
    const { parent, pricing } = item as CurrentLine;
    const detail =
      parent?.type === "subscription_item_details" ? parent.subscription_item_details : undefined;
    if (
      detail
        ? detail.subscription !== subscription || detail.proration !== false
        : item.type !== "subscription" ||
          item.proration !== false ||
          (item.subscription && id(item.subscription) !== subscription)
    )
      continue;
    const price = detail ? pricing?.type === "price_details" && pricing.price_details?.price : item.price?.id;
    if (!price || (price !== prices.starter && price !== prices.growth)) continue;
    const end = item.period?.end;
    if (!Number.isSafeInteger(end) || end <= 0 || !Number.isFinite(new Date(end * 1000).getTime())) continue;
    const plan = price === prices.growth ? ("growth" as const) : ("starter" as const);
    return { plan, periodEnd: new Date(end * 1000) };
  }
  return null;
}

export function bridalBillingAction(event: Stripe.Event, prices: Record<BillingProduct, string>) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      const owner = identity(session.metadata);
      const customer = id(session.customer);
      if (
        !customer ||
        owner?.product !== "credit_pack" ||
        session.mode !== "payment" ||
        session.payment_status !== "paid"
      )
        return null;
      const conversion = session.currency_conversion;
      if (
        !session.id ||
        (conversion?.source_currency ?? session.currency) !== "usd" ||
        (conversion?.amount_total ?? session.amount_total) !== offerCents.credit_pack ||
        (session.metadata?.bridalPrice && session.metadata.bridalPrice !== prices.credit_pack)
      )
        return null;
      return {
        kind: "pack" as const,
        customer,
        organizationId: owner.organizationId,
        reference: `bridal:checkout:${session.id}`,
      };
    }
    case "invoice.paid": {
      const invoice = event.data.object;
      const { parent } = invoice as CurrentInvoice;
      const details = parent?.type === "subscription_details" ? parent.subscription_details : undefined;
      const owner = identity(details?.metadata ?? invoice.subscription_details?.metadata);
      const customer = id(invoice.customer);
      const subscription = id(details?.subscription ?? invoice.subscription);
      if (
        !owner ||
        owner.product === "credit_pack" ||
        !customer ||
        !subscription ||
        invoice.status !== "paid"
      )
        return null;
      if (invoice.billing_reason !== "subscription_create" && invoice.billing_reason !== "subscription_cycle")
        return null;
      const billed = billedPlan(invoice, subscription, prices);
      if (!invoice.id || !billed) return null;
      return {
        kind: "renewal" as const,
        customer,
        subscription,
        organizationId: owner.organizationId,
        ...billed,
        reference: `bridal:invoice:${invoice.id}`,
      };
    }
    case "customer.subscription.deleted": {
      const sub = event.data.object;
      const owner = identity(sub.metadata);
      const customer = id(sub.customer);
      if (!owner || owner.product === "credit_pack" || !customer) return null;
      return {
        kind: "cancel" as const,
        customer,
        organizationId: owner.organizationId,
        subscription: sub.id,
      };
    }
    default:
      return null;
  }
}
