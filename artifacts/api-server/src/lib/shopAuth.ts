import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { Request } from "express";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, organizationsTable, ownerSessionsTable, venuesTable } from "@workspace/db";
import { seedStarterGowns } from "./starterGowns.js";
import { getAppBaseUrl } from "./appUrl.js";

export const linkLifetime = 15 * 60 * 1000;
export const sessionLifetime = 7 * 24 * 60 * 60 * 1000;

export function shopAuthEnabled(): boolean {
  const env = process.env;
  return (
    (env.SHOP_AUTH_PROVIDER === "password" ||
      (env.SHOP_AUTH_PROVIDER === "email" &&
        Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim()) &&
        (env.NODE_ENV !== "production" || !env.EMAIL_FROM?.includes("onboarding@resend.dev")))) &&
    env.DATABASE_SCHEMA === "aislework" &&
    Boolean(env.DATABASE_URL?.trim()) &&
    (env.SESSION_SECRET?.trim().length ?? 0) >= 32 &&
    (env.NODE_ENV !== "production" || getAppBaseUrl().startsWith("https://"))
  );
}

export function digest(purpose: "session" | "link" | "browser" | "limit", token: string) {
  const scope =
    purpose === "session" && process.env.SHOP_AUTH_PROVIDER === "password"
      ? "password-session"
      : purpose;
  return createHmac("sha256", process.env.SESSION_SECRET!)
    .update(scope + ":" + token)
    .digest("hex");
}

export function shopCookie() {
  return process.env.NODE_ENV === "production" ? "__Host-aislework" : "aislework";
}

export function sessionHash(req: Request): string | null {
  const value = req.cookies?.[shopCookie()];
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value)
    ? digest("session", value)
    : null;
}

export async function shopSession(req: Request) {
  if (!shopAuthEnabled()) return null;
  const hash = sessionHash(req);
  if (!hash) return null;
  // Only the verified identity can establish ownership. Contact addresses and
  // the legacy, editable venue owner_email are never used for authorization.
  const [row] = await db
    .select({ org: organizationsTable, email: ownerSessionsTable.ownerEmail })
    .from(ownerSessionsTable)
    .innerJoin(
      organizationsTable,
      process.env.SHOP_AUTH_PROVIDER === "password"
        ? sql`${organizationsTable.id} = (
          SELECT c.organization_id FROM owner_credentials c
          WHERE c.id = owner_sessions.credential_id AND c.owner_email = ${ownerSessionsTable.ownerEmail}
        )`
        : sql`organizations.verified_owner_email = ${ownerSessionsTable.ownerEmail}`,
    )
    .where(
      and(
        eq(ownerSessionsTable.sessionHash, hash),
        eq(ownerSessionsTable.revoked, false),
        gt(ownerSessionsTable.expiresAt, new Date()),
      ),
    );
  return row ?? null;
}

export async function redeemShopLink(
  token: string,
  sameBrowser: boolean,
  email?: string,
  newShopName?: string,
) {
  return db.transaction(async (tx) => {
    // Lock before checking. A concurrent redemption must wait for this
    // transaction and can never issue a second valid session.
    const link = (
      await tx.execute<{ id: number; owner_email: string; shop_name: string | null }>(sql`
      SELECT id, owner_email, shop_name FROM owner_login_tokens
      WHERE token_hash = ${digest("link", token)} AND used_at IS NULL AND expires_at > now()
      FOR UPDATE
    `)
    ).rows[0];
    if (!link) return { status: 410 } as const;
    if (!sameBrowser && link.owner_email !== email) return { status: 403 } as const;
    const owner = link.owner_email;
    const name = link.shop_name ?? newShopName;
    // Two different valid links for the same email still provision one
    // organization, one location and one set of trial credits.
    const created =
      name &&
      (
        await tx.execute<{ id: number; name: string }>(sql`
      INSERT INTO organizations (clerk_org_id, name, verified_owner_email)
      VALUES (${"shop:" + randomUUID()}, ${name}, ${owner})
      ON CONFLICT (verified_owner_email) DO NOTHING RETURNING id, name
    `)
      ).rows[0];
    if (created) await firstLocation(tx, created, owner, true);
    const org =
      created ||
      (
        await tx.execute<{ name: string }>(sql`
      SELECT name FROM organizations WHERE verified_owner_email = ${owner}
    `)
      ).rows[0];
    if (!org) return { status: 409 } as const;
    await tx.execute(sql`UPDATE owner_login_tokens SET used_at = now() WHERE id = ${link.id}`);
    const session = randomBytes(32).toString("base64url");
    await tx.insert(ownerSessionsTable).values({
      sessionHash: digest("session", session),
      ownerEmail: owner,
      expiresAt: new Date(Date.now() + sessionLifetime),
    });
    return { status: 200, email: owner, shopName: org.name, session } as const;
  });
}

export async function firstLocation(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  created: { id: number; name: string },
  owner: string,
  verified: boolean,
) {
  const slug = created.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replace(/^-|-$/g, "");
  const [shop] = await tx
    .insert(venuesTable)
    .values({
      organizationId: created.id,
      name: created.name,
      ownerEmail: owner,
      contactEmail: verified ? owner : null,
      slug: (slug || "shop") + "-" + randomBytes(6).toString("hex"),
      creditsBalance: 0,
    })
    .returning({ id: venuesTable.id });
  await seedStarterGowns(tx, created.id, shop.id);
}
