import { Router, type IRouter } from "express";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, coupleSessionsTable, dressesTable, leadsTable, lookbooksTable } from "@workspace/db";
import { consentRecordsTable } from "@workspace/db/schema";
import { CreateLeadBody } from "@workspace/api-zod";
import { requireOrg } from "../lib/orgAuth.js";
import { isWellFormedLookbookToken } from "../lib/lookbookToken.js";
import { rateLimit, clientKey } from "../lib/rateLimit.js";
import { lookbookUsability } from "../lib/lookbookPolicy.js";

const router: IRouter = Router();

// GET /leads — the caller's org leads for the console.
router.get("/leads", async (req, res): Promise<void> => {
  const ctx = await requireOrg(req, res);
  if (!ctx) return;

  const rows = await db
    .select({ lead: leadsTable, gown: dressesTable.styleName, sku: dressesTable.sku })
    .from(leadsTable)
    .leftJoin(
      coupleSessionsTable,
      and(
        eq(leadsTable.sessionId, coupleSessionsTable.id),
        eq(leadsTable.shopId, coupleSessionsTable.venueId),
      ),
    )
    .leftJoin(
      dressesTable,
      and(
        eq(dressesTable.organizationId, ctx.org.id),
        eq(coupleSessionsTable.styleId, sql`'dress:' || ${dressesTable.id}::text`),
      ),
    )
    .where(eq(leadsTable.organizationId, ctx.org.id))
    .orderBy(desc(leadsTable.createdAt));

  res.json({
    leads: rows.map(({ lead: row, gown, sku }) => ({
      gown,
      sku,
      id: row.id,
      email: row.email,
      name: row.name,
      phone: row.phone,
      source: row.source,
      shopId: row.shopId,
      lookbookId: row.lookbookId,
      createdAt: row.createdAt,
    })),
  });
});

// POST /leads — public capture from the remote flow (on an explicit fitting request).
// Org + shop are derived from the lookbook token, so a caller cannot attribute a
// lead to an org they don't belong to.
router.post("/leads", async (req, res): Promise<void> => {
  if (!await rateLimit(`lead:${clientKey(req)}`, 20, 60 * 60 * 1000)) {
    res.status(429).json({ error: "Too many submissions from this address. Try again later." });
    return;
  }

  const parsed = CreateLeadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { lookbookToken, email, name, phone, shareToken } = parsed.data;

  if (!isWellFormedLookbookToken(lookbookToken)) {
    res.status(404).json({ error: "This link isn't valid." });
    return;
  }

  const created = await db.transaction(async tx => {
    const [lookbook] = await tx
      .select({
        id: lookbooksTable.id,
        organizationId: lookbooksTable.organizationId,
        shopId: lookbooksTable.shopId,
        status: lookbooksTable.status,
        expiresAt: lookbooksTable.expiresAt,
      })
      .from(lookbooksTable)
      .where(eq(lookbooksTable.token, lookbookToken))
      .limit(1)
      .for("share");
    if (!lookbook || !lookbookUsability(lookbook, new Date()).usable) return "invalid-link";

    // A failed preview can still lead to an in-store fitting. The same private
    // session, consent and address checks apply. Never send the image.
    let sessionId: number | null = null;
    if (shareToken) {
      const [session] = await tx
        .select({ id: coupleSessionsTable.id })
        .from(coupleSessionsTable)
        .innerJoin(consentRecordsTable, eq(consentRecordsTable.sessionId, coupleSessionsTable.id))
        .where(
          and(
            eq(coupleSessionsTable.shareToken, shareToken),
            inArray(coupleSessionsTable.status, ["ready", "failed"]),
            eq(coupleSessionsTable.venueId, lookbook.shopId),
            eq(coupleSessionsTable.coupleEmail, email.trim().toLowerCase()),
            eq(consentRecordsTable.lookbookId, lookbook.id),
            eq(consentRecordsTable.affirmative, true),
            isNull(consentRecordsTable.revokedAt),
            isNull(consentRecordsTable.purgedAt),
          ),
        )
        .limit(1)
        .for("update");
      if (!session) return "invalid-fitting";
      // Serialize double taps and network retries against the same fitting.
      const [existing] = await tx.select().from(leadsTable)
        .where(and(eq(leadsTable.sessionId, session.id), eq(leadsTable.lookbookId, lookbook.id)))
        .limit(1);
      if (existing) return existing;
      sessionId = session.id;
    }

    const [created] = await tx
      .insert(leadsTable)
      .values({
        organizationId: lookbook.organizationId,
        shopId: lookbook.shopId,
        lookbookId: lookbook.id,
        sessionId,
        email: email.trim().toLowerCase(),
        name: name?.trim() ?? null,
        phone: phone?.trim() ?? null,
        source: "remote_flow",
      })
      .returning();

    return created!;
  });
  if (created === "invalid-link") {
    res.status(404).json({ error: "This link isn't valid." });
    return;
  }
  if (created === "invalid-fitting") {
    res.status(400).json({ error: "This fitting is unavailable." });
    return;
  }
  res.status(201).json({ id: created.id, email: created.email, createdAt: created.createdAt });
});

export default router;
