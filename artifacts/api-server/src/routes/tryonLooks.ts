import { refundCreditsForSession } from "../lib/credits.js";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { createHash, randomUUID } from "crypto";
import {
  db,
  lookbooksTable,
  lookbookDressesTable,
  dressesTable,
  dressMediaTable,
  coupleSessionsTable,
  coupleMediaTable,
  uploadIntentsTable,
  creditTransactionsTable,
  organizationsTable,
} from "@workspace/db";
import { consentRecordsTable } from "@workspace/db/schema";
import { GenerateTryonLookBody } from "@workspace/api-zod";
import { rateLimit, clientKey, releaseSubmittedPhoto } from "../lib/rateLimit.js";
import { hash } from "../retail/common";
import { logger } from "../lib/logger.js";
import { isWellFormedLookbookToken } from "../lib/lookbookToken.js";
import { lookbookUsability, retentionExpiryFor } from "../lib/lookbookPolicy.js";
import { decideLookDebit } from "../lib/lookDebit.js";
import { orderDressMediaForGeneration } from "../lib/dressCoverage.js";
import { VISUALIZATION_DISCLAIMER } from "../lib/tryonQuality.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { assertReferenceImageQuality } from "../lib/referenceImageQuality.js";
import { runRetentionPurge } from "../lib/retentionPurgeExecutor.js";
import {
  gatherSessionObjectKeys,
  deleteObject,
  finalizeSessionsPurge,
} from "../lib/retentionPurgeSweeper.js";
import type { SessionRetentionRecord } from "../lib/retentionPurge.js";

const router: IRouter = Router();
const storage = new ObjectStorageService();

async function fetchBuffer(objectKey: string): Promise<Buffer | null> {
  try {
    const file = await storage.getObjectEntityFile(objectKey);
    const [content] = await file.download();
    return content as Buffer;
  } catch (err) {
    logger.warn("Try-on reference unavailable");
    return null;
  }
}

class LookConflict extends Error {}

router.post(["/try/:lookbookToken/looks", "/try/:lookbookToken/jobs"], createLook);

async function createLook(req: Request, res: Response): Promise<void> {
  const token = req.params.lookbookToken;
  if (typeof token !== "string" || !isWellFormedLookbookToken(token)) {
    res.status(404).json({ error: "This link isn't valid." });
    return;
  }
  const parsed = GenerateTryonLookBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const body = parsed.data;
  if (body.consent !== true) {
    res.status(400).json({ error: "Please confirm consent to create your try-on." });
    return;
  }

  const [lookbook] = await db.select().from(lookbooksTable).where(eq(lookbooksTable.token, token)).limit(1);
  if (!lookbook) {
    res.status(404).json({ error: "This link isn't valid." });
    return;
  }
  const usability = lookbookUsability(lookbook, new Date());
  if (!usability.usable) {
    res.status(409).json({ error: `This lookbook is ${usability.reason}.` });
    return;
  }

  // The dress must belong to this lookbook.
  const [link] = await db
    .select({ dressId: lookbookDressesTable.dressId })
    .from(lookbookDressesTable)
    .where(
      and(eq(lookbookDressesTable.lookbookId, lookbook.id), eq(lookbookDressesTable.dressId, body.dressId)),
    )
    .limit(1);
  if (!link) {
    res.status(404).json({ error: "That dress isn't in this lookbook." });
    return;
  }

  const [dress] = await db.select().from(dressesTable).where(eq(dressesTable.id, body.dressId)).limit(1);
  if (!dress || dress.organizationId !== lookbook.organizationId || dress.status === "discontinued") {
    res.status(404).json({ error: "That dress isn't available." });
    return;
  }

  // Bride photo: download, validate quality, fingerprint for the consent record.
  if (!body.bridePhotoObjectKey.startsWith("/objects/uploads/")) {
    res.status(400).json({
      error: "Your photo upload is not valid. Please upload it again.",
    });
    return;
  }
  const availableUpload = () =>
    and(
      eq(uploadIntentsTable.objectKey, body.bridePhotoObjectKey),
      eq(uploadIntentsTable.venueId, lookbook.shopId),
      eq(uploadIntentsTable.purpose, "couple"),
      isNull(uploadIntentsTable.consumedAt),
      gte(uploadIntentsTable.expiresAt, new Date()),
    );
  const [intent] = await db
    .select({ id: uploadIntentsTable.id })
    .from(uploadIntentsTable)
    .where(availableUpload())
    .limit(1);
  if (!intent) {
    res.status(409).json({ error: "Please upload a fresh photo for this lookbook." });
    return;
  }
  const brideBuffer = await fetchBuffer(body.bridePhotoObjectKey);
  if (!brideBuffer) {
    res.status(400).json({ error: "We couldn't find your photo. Please upload it again." });
    return;
  }
  // Reject unusable files before reserving a credit. The worker does the provider review.
  try {
    await assertReferenceImageQuality({
      buffer: brideBuffer,
      label: "Your photo",
      minEdgePx: 256,
      profile: "couple",
    });
  } catch {
    res.status(400).json({ error: "Please choose a clearer full-length photo." });
    return;
  }
  const fingerprint = createHash("sha256").update(brideBuffer).digest("hex");

  // Dress references: front required, then detail/fabric/back for garment fidelity.
  const media = await db
    .select({
      objectKey: dressMediaTable.objectKey,
      coverage: dressMediaTable.coverage,
    })
    .from(dressMediaTable)
    .where(eq(dressMediaTable.dressId, dress.id))
    .orderBy(dressMediaTable.displayOrder, dressMediaTable.id);
  const ordered = orderDressMediaForGeneration(media);
  if (!ordered.some((m) => m.coverage === "front")) {
    res.status(400).json({ error: "This dress isn't ready to try on yet." });
    return;
  }
  // Reserve a shop credit, record usage, and consume this upload in one transaction.
  const shareToken = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "").slice(0, 8);
  const charge = await db
    .transaction(async (tx) => {
      const [lb] = await tx
        .select()
        .from(lookbooksTable)
        .where(eq(lookbooksTable.id, lookbook.id))
        .limit(1)
        .for("update");
      if (!lb) return null;
      if (!lookbookUsability(lb, new Date()).usable)
        throw new LookConflict("This lookbook is no longer available.");
      const [org] = await tx
        .select({
          id: organizationsTable.id,
          creditsBalance: organizationsTable.creditsBalance,
          packCredits: organizationsTable.packCredits,
          plan: organizationsTable.plan,
          paidThrough: organizationsTable.billingPeriodEnd,
        })
        .from(organizationsTable)
        .where(eq(organizationsTable.id, lb.organizationId))
        .limit(1)
        .for("update");
      if (!org) return { failed: "insufficient_org_credits" as const };

      const paid =
        (org.plan === "starter" || org.plan === "growth") && org.paidThrough && org.paidThrough > new Date();
      const carry = Boolean(
        paid &&
        org.creditsBalance < 1 &&
        (await tx.execute(sql`select from retail_usage where org_id=${org.id} and continuity`)).rows.length,
      );
      const decision = decideLookDebit({
        plan: org.plan,
        carry,
        creditsUsed: lb.creditsUsed,
        orgCreditsBalance: org.creditsBalance,
      });
      if (!decision.ok) return { failed: decision.reason };

      const packDebit = decision.cost > 0 && org.packCredits > 0 && org.creditsBalance <= org.packCredits;
      if (decision.cost > 0) {
        await tx
          .update(lookbooksTable)
          .set({ creditsUsed: decision.nextCreditsUsed })
          .where(eq(lookbooksTable.id, lb.id));
        await tx
          .update(organizationsTable)
          .set({
            creditsBalance: decision.nextOrgBalance,
            packCredits: org.packCredits - (packDebit ? 1 : 0),
          })
          .where(eq(organizationsTable.id, org.id));
      }
      const consumed = await tx
        .update(uploadIntentsTable)
        .set({ consumedAt: new Date() })
        .where(availableUpload())
        .returning({ id: uploadIntentsTable.id });
      if (!consumed.length) throw new LookConflict("Please upload a fresh photo for this lookbook.");

      const [session] = await tx
        .insert(coupleSessionsTable)
        .values({
          venueId: lb.shopId,
          styleId: `dress:${dress.id}`,
          status: "processing",
          coupleEmail: body.brideEmail.trim().toLowerCase(),
          shareToken,
          creditsCharged: decision.cost,
        })
        .returning({ id: coupleSessionsTable.id });

      if (body.roomKey) {
        const room = (
          await tx.execute<{ id: number }>(
            sql`select id from retail_rooms where book_id=${lookbook.id} and owner_hash=${hash(body.roomKey)} for update`,
          )
        ).rows[0];
        if (!room) throw new LookConflict("Refresh your private fitting and try again.");
        const otherEmail = await tx.execute(
          sql`select from retail_looks l join couple_sessions s on s.id=l.session_id where l.room_id=${room.id} and s.couple_email<>${body.brideEmail.trim().toLowerCase()} limit 1`,
        );
        if (otherEmail.rows.length)
          throw new LookConflict("Use the same email as your first look, or start a separate room.");
        await tx.execute(
          sql`insert into retail_looks(session_id,room_id,dress_id)values(${session!.id},${room.id},${dress.id})`,
        );
        await tx.execute(sql`update retail_rooms set updated_at=now() where id=${room.id}`);
      }
      await tx.insert(coupleMediaTable).values({
        sessionId: session!.id,
        objectKey: body.bridePhotoObjectKey,
      });
      await tx.insert(consentRecordsTable).values({
        sessionId: session!.id,
        lookbookId: lookbook.id,
        subjectEmail: body.brideEmail.trim().toLowerCase(),
        consentType: "image_use",
        fingerprint,
        affirmative: true,
        retentionExpiresAt: retentionExpiryFor(new Date()),
      });

      await tx.insert(creditTransactionsTable).values({
        organizationId: org.id,
        venueId: lb.shopId,
        delta: -decision.cost,
        reason: "session_debit",
        sessionId: session!.id,
      });

      await tx.execute(sql`insert into fitting_jobs(session_id,org_id,dress_id,pack_debit)
        values(${session!.id},${org.id},${dress.id},${packDebit})`);
      return { session: session!, organizationId: org.id };
    })
    .catch((err: unknown) => {
      if (!(err instanceof LookConflict)) throw err;
      return { conflict: err.message };
    });
  if (charge && "conflict" in charge) {
    res.status(409).json({ error: charge.conflict });
    return;
  }

  if (!charge) {
    res.status(404).json({ error: "This link isn't valid." });
    return;
  }
  if ("failed" in charge) {
    res.status(402).json({
      error:
        "Your boutique needs to add credits before it can create another preview. Please contact your stylist.",
    });
    return;
  }

  await releaseSubmittedPhoto(clientKey(req), body.bridePhotoObjectKey).catch(() =>
    logger.warn("Upload slot cleanup deferred"),
  );

  // The browser returns immediately. Older clients can still wait for a result.
  if (req.path.endsWith("/looks")) {
    const deadline = Date.now() + 100_000;
    while (Date.now() < deadline && !res.destroyed) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const [value] = (
        await db.execute<{
          status: string;
          object_key: string | null;
          quality_report: Record<string, number> | null;
        }>(sql`
        select s.status,a.object_key,a.quality_report from couple_sessions s
        left join generated_assets a on a.session_id=s.id where s.id=${charge.session.id}`)
      ).rows;
      if (value?.status === "failed") {
        res.status(502).json({
          error: "This look could not be delivered. No credit was used.",
        });
        return;
      }
      if (value?.status === "ready" && value.object_key) {
        const report = value.quality_report;
        res.status(201).json({
          objectKey: value.object_key,
          shareToken,
          disclaimer: VISUALIZATION_DISCLAIMER,
          consultantReview: false,
          brideLikenessScore: report?.brideLikenessScore,
          garmentFidelityScore: report?.garmentFidelityScore,
          bodyProportionScore: report?.bodyProportionScore,
        });
        return;
      }
    }
  }
  if (!res.destroyed) res.status(202).json({ shareToken });
}

// POST /try/looks/:shareToken/forget — the bride's "delete everything about me"
// Legacy looks use the share token. New looks also require the room key. Immediately hard-
// deletes her look imagery and scrubs the consent fingerprint. Reuses the
// retention executor so a session is only marked purged after every one of its
// storage objects is confirmed deleted. Idempotent — safe to call repeatedly.
router.post("/try/looks/:shareToken/forget", async (req, res): Promise<void> => {
  if (!(await rateLimit(`forget:${clientKey(req)}`, 20, 60 * 60 * 1000))) {
    res.status(429).json({ error: "Too many requests. Please wait a bit." });
    return;
  }

  const shareToken = req.params.shareToken;
  if (!shareToken || shareToken.length < 16) {
    res.status(404).json({ error: "We couldn't find that try-on." });
    return;
  }

  const [session] = await db
    .select({ id: coupleSessionsTable.id })
    .from(coupleSessionsTable)
    .where(eq(coupleSessionsTable.shareToken, shareToken))
    .limit(1);
  if (!session) {
    res.status(404).json({ error: "We couldn't find that try-on." });
    return;
  }

  const [privateLook] = (
    await db.execute<{ owner_hash: string }>(
      sql`select r.owner_hash from retail_looks l join retail_rooms r on l.room_id=r.id where l.session_id=${session.id}`,
    )
  ).rows;
  if (privateLook && privateLook.owner_hash !== hash(req.get("X-Glimpse-Room") || "")) {
    res.status(403).json({
      error: "Open your original dressing room to remove this look.",
    });
    return;
  }
  // Fence publication and revoke share access before enumerating objects.
  await refundCreditsForSession(session.id, "Fitting withdrawn", {revoke:true});
  const { sourceBySession, derivedBySession } = await gatherSessionObjectKeys([session.id]);
  const record: SessionRetentionRecord = {
    sessionId: session.id,
    // revokedAt set → collectPurgeTargets selects it regardless of the horizon.
    consent: {
      revokedAt: new Date(),
      retentionExpiresAt: null,
      purgedAt: null,
    },
    sourceObjectKeys: sourceBySession.get(session.id) ?? [],
    derivedObjectKeys: derivedBySession.get(session.id) ?? [],
  };

  try {
    const result = await runRetentionPurge({
      loadDueRecords: async () => [record],
      deleteObject,
      finalizePurge: (ids, now) => finalizeSessionsPurge(ids, now, { markRevoked: true }),
    });
    const hadImagery = record.sourceObjectKeys.length + record.derivedObjectKeys.length > 0;
    if (result.sessionsPurged === 0 && hadImagery) {
      // A storage delete failed — never claim deletion that did not happen.
      res.status(502).json({
        error: "We couldn't fully delete your try-on. Please try again.",
      });
      return;
    }
    res.status(200).json({ deleted: true });
  } catch (err) {
    logger.error({ err, sessionId: session.id }, "subject forget-me purge failed");
    res.status(502).json({
      error: "We couldn't delete your try-on right now. Please try again.",
    });
  }
});

export default router;
