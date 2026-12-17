import { createHash } from "node:crypto";
import { Router, type IRouter } from "express";
import { RequestShopAccessBody } from "@workspace/api-zod";
import { clientKey, rateLimit } from "../lib/rateLimit.js";
import { getSupabaseAdmin } from "../lib/objectStorage.js";

const router: IRouter = Router();

router.post("/shop-access", async (req, res): Promise<void> => {
  if (!await rateLimit(`shop-access:${clientKey(req)}`, 15, 60 * 60 * 1000)) {
    res.status(429).json({ error: "Too many requests. Try again later." });
    return;
  }
  const parsed = RequestShopAccessBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.shopName.trim()) {
    res.status(400).json({ error: "Enter the shop name and a valid email." });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const shopName = parsed.data.shopName.trim();
  const plan = parsed.data.plan;
  const id = createHash("sha256")
    .update(JSON.stringify([email, shopName, plan]))
    .digest("hex");
  try {
    // Keep shop inquiries outside the bride media paths and deduplicate identical retries.
    const storage = getSupabaseAdmin().storage;
    const bucket = process.env.SUPABASE_STORAGE_BUCKET || "glimpse";
    const { data } = await storage.getBucket(bucket);
    if (data?.public !== false) throw new Error("Private storage required");
    const record = JSON.stringify({ email, shopName, plan, requestedAt: new Date().toISOString() });
    const { error } = await storage.from(bucket).upload(`shop-access/${id}.json`, Buffer.from(record), {
      contentType: "application/json",
      upsert: false,
    });
    if (
      error &&
      !(
        "statusCode" in error &&
        String(error.statusCode) === "409" &&
        /duplicate|already exists/i.test(error.message)
      )
    ) {
      throw error;
    }
    res.status(204).end();
  } catch {
    res.status(503).json({ error: "We couldn't save your request. Please try again." });
  }
});

export default router;
