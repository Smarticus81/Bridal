import { randomBytes } from "node:crypto";
import { Router, type IRouter, type ErrorRequestHandler } from "express";
import { eq, sql } from "drizzle-orm";
import { db, ownerLoginTokensTable, ownerSessionsTable } from "@workspace/db";
import { SendShopLinkBody, VerifyShopLinkBody } from "@workspace/api-zod";
import { requireOwnerMutationOrigin } from "../lib/orgAuth.js";
import { rateLimit, clientKey } from "../lib/rateLimit.js";
import { sendShopSignInLink } from "../lib/emailService.js";
import {
  digest,
  shopAuthEnabled,
  shopCookie,
  sessionHash,
  shopSession,
  redeemShopLink,
  linkLifetime,
  sessionLifetime,
} from "../lib/shopAuth.js";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
});

router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!shopAuthEnabled()) return res.status(503).json({ error: "Shop sign-in is unavailable." });
  if (!requireOwnerMutationOrigin(req, res)) return;
  if (
    req.method === "POST" &&
    req.path !== "/logout" &&
    !rateLimit("shop-auth:" + clientKey(req), 45, 15 * 60_000)
  ) {
    return res.status(429).json({ error: "Please try again later." });
  }
  return next();
});

router.post("/link", async (req, res) => {
  const input = SendShopLinkBody.safeParse(req.body);
  if (!input.success || (input.data.shopName !== undefined && !input.data.shopName.trim())) {
    return res.status(400).json({ error: "Check your shop name and email address." });
  }
  const email = input.data.email.toLowerCase();
  if (
    !rateLimit("shop-mail:" + clientKey(req), 15, 60 * 60_000) ||
    !rateLimit("shop-to:" + digest("limit", email), 5, 15 * 60_000)
  ) {
    return res.status(429).json({ error: "Please try again later." });
  }
  const token = randomBytes(32).toString("base64url");
  const hash = digest("link", token);
  // Registration and sign-in are indistinguishable until proof of ownership.
  await db.execute(sql`
    INSERT INTO owner_login_tokens (token_hash, owner_email, expires_at, shop_name)
    VALUES (${hash}, ${email}, ${new Date(Date.now() + linkLifetime).toISOString()}, ${input.data.shopName?.trim() ?? null})
  `);
  if (!(await sendShopSignInLink(email, token))) {
    await db.delete(ownerLoginTokensTable).where(eq(ownerLoginTokensTable.tokenHash, hash));
    return res.status(503).json({ error: "We couldn't send a link. Please try again." });
  }
  res.cookie(shopCookie() + "-intent", digest("browser", token), {
    ...cookieOptions(),
    maxAge: linkLifetime,
  });
  return res.status(204).end();
});

router.post("/verify", async (req, res) => {
  const input = VerifyShopLinkBody.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Invalid link." });
  const { token, shopName, email } = input.data;
  const sameBrowser = req.cookies?.[shopCookie() + "-intent"] === digest("browser", token);
  const result = await redeemShopLink(token, sameBrowser, email?.toLowerCase(), shopName?.trim());
  if (result.status === 403)
    return res.status(403).json({ error: "Confirm the email that received this link." });
  if (result.status === 409) return res.status(409).json({ error: "Enter your bridal shop name." });
  if (result.status === 410)
    return res.status(410).json({ error: "This link has expired or was already used." });
  res.clearCookie(shopCookie() + "-intent", cookieOptions());
  res.cookie(shopCookie(), result.session, { ...cookieOptions(), maxAge: sessionLifetime });
  return res.json({ email: result.email, shopName: result.shopName });
});

router.get("/session", async (req, res) => {
  const session = await shopSession(req);
  if (!session) return res.status(401).json({ error: "Sign in required." });
  return res.json({ email: session.email, shopName: session.org.name });
});

router.post("/logout", async (req, res) => {
  const hash = sessionHash(req);
  if (hash)
    await db
      .update(ownerSessionsTable)
      .set({ revoked: true })
      .where(eq(ownerSessionsTable.sessionHash, hash));
  res.clearCookie(shopCookie(), cookieOptions());
  return res.status(204).end();
});

const onError: ErrorRequestHandler = (_error, _req, res, _next) => {
  logger.error("Shop authentication failed");
  res.status(503).json({ error: "Shop sign-in is temporarily unavailable." });
};
router.use(onError);
export default router;
