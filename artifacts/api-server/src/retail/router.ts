import { Router, type IRouter, type ErrorRequestHandler } from "express";
import { z } from "zod";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireOrg, requireOwnerMutationOrigin } from "../lib/orgAuth";
import { ObjectStorageService } from "../lib/objectStorage";
import { logger } from "../lib/logger";
import { rateLimit, clientKey } from "../lib/rateLimit";
import { shop } from "./shop";
import { room, ballot } from "./room";
import { subscription } from "./delivery";
import { Problem, active, ensure, key, id, pollFrom, visible } from "./common";
const router: IRouter = Router();
router.use(async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!await rateLimit("retail:" + req.path.split("/")[1] + ":" + clientKey(req), 240, 60000))
    return next(new Problem("Please wait a moment before trying again.", 429));
  next();
});
router.post("/shop", async (req, res) => {
  if (!requireOwnerMutationOrigin(req, res)) return;
  const ctx = await requireOrg(req, res);
  if (ctx) res.json(await shop(req.body, ctx.org.id, ctx.orgRole === "org:admin"));
});
router.get("/store/:slug", async (req, res) => {
  const [r] = (
    await db.execute(
      sql`select b.token from retail_stores st join venues v on v.id=st.shop_id join lookbooks b on b.id=st.book_id and b.shop_id=v.id where v.slug=${req.params.slug} and ${active}`,
    )
  ).rows;
  ensure(r, "This shop’s collection is closed. Contact the boutique for a new invitation.");
  res.json(r);
});
router.post("/room", async (req, res) => {
  res.json(await room(req.body));
});
router.post("/ballot", async (req, res) => {
  res.json(await ballot(req.body));
});
router.post("/subscription", async (req, res) => {
  res.json(await subscription(req.body));
});
router.get("/photo/:key/:sessionId", async (req, res) => {
  const [image] = (
    await db.execute<{ object_key: string }>(
      sql`select a.object_key from ${pollFrom} where r.poll_key=${key.parse(req.params.key)} and l.session_id=${id.parse(Number(req.params.sessionId))} and ${visible} limit 1`,
    )
  ).rows;
  ensure(image);
  const file = await new ObjectStorageService().getObjectEntityFile(image.object_key);
  const [buffer] = await file.download();
  res
    .type(image.object_key.endsWith(".png") ? "png" : image.object_key.endsWith(".webp") ? "webp" : "jpeg")
    .send(buffer);
});
const handle: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: "Check the required fields and try again." });
    return;
  }
  if (err instanceof Problem) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err?.code === "23505") {
    res.status(409).json({ error: "This entry already exists. Refresh to see the latest changes." });
    return;
  }
  logger.error({ type: err?.name, code: err?.code }, "Retail request failed");
  res.status(500).json({ error: "Could not complete this action. Please retry." });
};
router.use(handle);
export default router;
