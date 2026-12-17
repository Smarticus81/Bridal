import { db, dressesTable, dressMediaTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { FittingRejected, reserveOutput, type Job } from "./fittingQueue.js";
import { orderDressMediaForGeneration, type DressMediaCoverage } from "./dressCoverage.js";
import { assertReferenceImageQuality } from "./referenceImageQuality.js";
import { reviewBridePhoto } from "./bridePhotoReview.js";
import { runTryonLook, type DressReference } from "./runTryonLook.js";
import { TryonQualityError } from "./tryonQuality.js";
import { ObjectStorageService, mimeTypeFromObjectPath } from "./objectStorage.js";

const storage = new ObjectStorageService();
async function fetchImage(path: string) {
  const file = await storage.getObjectEntityFile(path);
  const [content] = await file.download();
  return { buffer: content as Buffer, mimeType: mimeTypeFromObjectPath(path) };
}

export async function renderFitting(job: Job) {
  const [source] = (
    await db.execute<{ object_key: string; fingerprint: string }>(sql`
    select m.object_key,c.fingerprint from consent_records c join couple_media m on m.session_id=c.session_id
    join lookbooks b on b.id=c.lookbook_id join lookbook_dresses ld on ld.lookbook_id=b.id
    where c.session_id=${job.session_id} and c.affirmative and c.purged_at is null and c.revoked_at is null
      and c.retention_expires_at>now() and b.organization_id=${job.org_id} and ld.dress_id=${job.dress_id}
      and b.status not in ('expired','revoked') and b.expires_at>now() limit 1`)
  ).rows;
  if (!source || !job.dress_id)
    throw new FittingRejected("Your invitation has closed. Please ask the boutique for a new link.");
  const [dress] = await db
    .select()
    .from(dressesTable)
    .where(and(eq(dressesTable.id, job.dress_id), eq(dressesTable.organizationId, job.org_id)));
  if (!dress || dress.status === "discontinued")
    throw new FittingRejected("This gown is no longer available.");
  const bride = await fetchImage(source.object_key);
  if (createHash("sha256").update(bride.buffer).digest("hex") !== source.fingerprint)
    throw new FittingRejected("Please upload your photo again.");
  const check = await assertReferenceImageQuality({
    buffer: bride.buffer,
    label: "Your photo",
    minEdgePx: 256,
    profile: "couple",
  });
  // A cancellation during an in-flight provider call must prevent any
  // further model requests or quality retries with the withdrawn photo.
  const beforeRequest = async () => {
    const valid = await db.execute(sql`select 1 from fitting_jobs j
      join consent_records c on c.session_id=j.session_id
      join lookbooks b on b.id=c.lookbook_id
      where j.session_id=${job.session_id} and j.lease_id=${job.lease_id} and j.lease_until>now()
        and c.affirmative and c.revoked_at is null and c.purged_at is null and c.retention_expires_at>now()
        and b.expires_at>now() and b.status not in ('expired','revoked')`);
    if (!valid.rows.length) throw new FittingRejected("This fitting has closed.");
  };
  await beforeRequest();
  const review = await reviewBridePhoto(bride.buffer, check);
  if (!review.ok) throw new FittingRejected(review.reason);
  const media = await db
    .select()
    .from(dressMediaTable)
    .where(eq(dressMediaTable.dressId, job.dress_id))
    .orderBy(dressMediaTable.displayOrder, dressMediaTable.id);
  const refs: DressReference[] = [];
  for (const m of orderDressMediaForGeneration(media).slice(0, 6)) {
    refs.push({
      ...(await fetchImage(m.objectKey)),
      coverage: m.coverage as DressMediaCoverage,
    });
  }
  if (!refs.some((r) => r.coverage === "front"))
    throw new FittingRejected("Please ask the shop to check this gown’s photos.");
  const rejected = "We couldn’t match the gown accurately. Please try a different full-length photo.";
  const look = await runTryonLook({
    sessionId: job.session_id,
    beforeRequest,
    dress,
    brideReferences: [bride],
    dressReferences: refs,
  }).catch((err) => {
    if (err instanceof TryonQualityError) throw new FittingRejected(rejected);
    throw err;
  });
  if (look.consultantReview) throw new FittingRejected(rejected);
  const upload = await storage.getObjectEntityUploadURL(
    look.mimeType.includes("png") ? ".png" : look.mimeType.includes("webp") ? ".webp" : ".jpg",
  );
  const objectKey = storage.normalizeObjectEntityPath(upload);
  await reserveOutput(job, objectKey);
  const res = await fetch(upload, {
    method: "PUT",
    signal: AbortSignal.timeout(45000),
    headers: { "Content-Type": look.mimeType },
    body: look.polished,
  });
  if (!res.ok) throw new Error("Could not save fitting");
  return {
    objectKey,
    model: look.model,
    attempts: look.attempts,
    report: look.report as unknown as Record<string, unknown>,
  };
}
