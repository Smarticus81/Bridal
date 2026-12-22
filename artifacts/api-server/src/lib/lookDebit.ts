/** One metered look costs one credit, regardless of retries or model fallbacks. */
export const LOOK_CREDIT_COST = 1;

export interface LookDebitInput {
  // Read only from the locked organization row, never from the invitation or client.
  plan?: string;
  carry?: boolean;
  creditsUsed: number;
  orgCreditsBalance: number;
}

export type LookDebitDecision =
  | { ok: true; cost: number; nextCreditsUsed: number; nextOrgBalance: number }
  | { ok: false; reason: "insufficient_org_credits" };

export function decideLookDebit(input: LookDebitInput): LookDebitDecision {
  if (input.plan === "admin") {
    return { ok: true, cost: 0, nextCreditsUsed: input.creditsUsed, nextOrgBalance: input.orgCreditsBalance };
  }
  if (!input.carry && input.orgCreditsBalance < LOOK_CREDIT_COST) {
    return { ok: false, reason: "insufficient_org_credits" };
  }
  return {
    ok: true,
    cost: LOOK_CREDIT_COST,
    nextCreditsUsed: input.creditsUsed + LOOK_CREDIT_COST,
    nextOrgBalance: input.orgCreditsBalance - LOOK_CREDIT_COST,
  };
}
