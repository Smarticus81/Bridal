import { randomBytes } from "node:crypto";
import { Router, type IRouter, type ErrorRequestHandler } from "express";
import { eq, sql } from "drizzle-orm";
import { db, ownerLoginTokensTable, ownerSessionsTable } from "@workspace/db";
import {
  createAccount,
  closeShop,
  resetAccount,
  signInAccount,
  PasswordServiceBusy,
} from "../lib/shopPasswords.js";
import {
  SendShopLinkBody,
  VerifyShopLinkBody,
  RegisterShopBody,
  DeleteShopAccountBody,
  SignInShopBody,
  RecoverShopBody,
} from "@workspace/api-zod";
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

router.use(async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!shopAuthEnabled()) return res.status(503).json({ error: "Shop sign-in is unavailable." });
  if (!requireOwnerMutationOrigin(req, res)) return;
  if (
    req.method === "POST" &&
    req.path !== "/logout" &&
    !(await rateLimit("shop-auth:" + clientKey(req), 45, 15 * 60_000))
  ) {
    return res.status(429).json({ error: "Please try again later." });
  }
  return next();
});

router.post(["/register", "/login", "/recover"], async (req, res) => {
  if (process.env.SHOP_AUTH_PROVIDER !== "password") return res.status(404).json({ error: "Not found" });
  const action = req.path.replace(/\/$/, "").toLowerCase();
  const registration = action === "/register";
  const recovery = action === "/recover";
  const schema = registration ? RegisterShopBody : recovery ? RecoverShopBody : SignInShopBody;
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Check your account details." });
  const { password } = parsed.data;
  const email = parsed.data.email.toLowerCase();
  const shopName =
    "shopName" in parsed.data && typeof parsed.data.shopName === "string" ? parsed.data.shopName.trim() : "";
  if (
    (registration && !shopName) ||
    ((registration || recovery) &&
      (Array.from(password.normalize("NFC").trim()).length < 15 || password.trim().toLowerCase() === email))
  ) {
    return res.status(400).json({
      error: "Use a password of at least 15 characters that differs from your email.",
    });
  }
  const address = clientKey(req);
  if (
    !(await rateLimit("shop-password:" + address, 20, 15 * 60_000)) ||
    (registration && !(await rateLimit("shop-create:" + address, 4, 60 * 60_000))) ||
    !(await rateLimit("shop-attempt:" + action + ":" + digest("limit", email), 10, 15 * 60_000))
  ) {
    return res.status(429).json({ error: "Too many attempts. Try again later." });
  }

  try {
    const options = { ...cookieOptions(), maxAge: sessionLifetime };
    if (registration || recovery) {
      const result = registration
        ? await createAccount(shopName, email, password)
        : "recoveryKey" in parsed.data && typeof parsed.data.recoveryKey === "string"
          ? await resetAccount(email, password, parsed.data.recoveryKey)
          : null;
      if (!result) return res.status(401).json({ error: "Check your email and recovery key." });
      res.cookie(shopCookie(), result.session, options);
      return res.json({ recoveryKey: result.recoveryKey });
    }
    const session = await signInAccount(email, password);
    if (!session) return res.status(401).json({ error: "Check your email and password." });
    res.cookie(shopCookie(), session, options);
    return res.status(204).end();
  } catch (err) {
    if (err instanceof PasswordServiceBusy)
      return res.status(429).json({ error: "Please try again shortly." });
    if (
      registration &&
      err instanceof Error &&
      err.cause &&
      typeof err.cause === "object" &&
      "code" in err.cause &&
      err.cause.code === "23505"
    ) {
      return res.status(409).json({ error: "Can’t create this account. Try signing in." });
    }
    throw err;
  }
});

router.post("/link", async (req, res) => {
  if (process.env.SHOP_AUTH_PROVIDER !== "email") return res.status(404).json({ error: "Not found" });
  const input = SendShopLinkBody.safeParse(req.body);
  if (!input.success || (input.data.shopName !== undefined && !input.data.shopName.trim())) {
    return res.status(400).json({ error: "Check your shop name and email address." });
  }
  const email = input.data.email.toLowerCase();
  if (
    !(await rateLimit("shop-mail:" + clientKey(req), 15, 60 * 60_000)) ||
    !(await rateLimit("shop-to:" + digest("limit", email), 5, 15 * 60_000))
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
  if (process.env.SHOP_AUTH_PROVIDER !== "email") return res.status(404).json({ error: "Not found" });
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
  res.cookie(shopCookie(), result.session, {
    ...cookieOptions(),
    maxAge: sessionLifetime,
  });
  return res.json({ email: result.email, shopName: result.shopName });
});

router.get("/session", async (req, res) => {
  const session = await shopSession(req);
  if (!session) return res.status(401).json({ error: "Sign in required." });
  return res.json({ email: session.email, shopName: session.org.name });
});

router.post("/delete", async (req, res) => {
  const owner = await shopSession(req);
  const hash = sessionHash(req);
  if (!hash || !owner || process.env.SHOP_AUTH_PROVIDER !== "password")
    return res.status(401).json({ error: "Sign in as the owner." });
  if (!(await rateLimit("close:" + owner.org.id, 5, 900000)))
    return res.status(429).json({ error: "Try again in 15 minutes." });
  const body = DeleteShopAccountBody.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "Confirm deletion." });
  const result = await closeShop(owner.org.id, hash, body.data.password);
  if (result === "billing")
    return res.status(409).json({
      error: "Cancel your subscription in Manage billing and wait for the paid period to end.",
    });
  if (result !== "closed") return res.status(403).json({ error: "Check your password." });
  res.clearCookie(shopCookie(), cookieOptions());
  return res.status(204).end();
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
