import { Router, type IRouter } from "express";
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  getTableColumns,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  db,
  dressesTable,
  dressMediaTable,
  uploadIntentsTable,
  venuesTable,
  type DressStatus,
} from "@workspace/db";
import {
  AddDressMediaBody,
  AddDressMediaParams,
  CreateDressBody,
  ImportDressesBody,
  ListDressesQueryParams,
} from "@workspace/api-zod";
import { requireOrg, requireOwnerMutationOrigin } from "../lib/orgAuth.js";
import { mimeTypeFromObjectPath, ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage.js";
import { assertReferenceImageQuality, MIN_REFERENCE_EDGE_PX } from "../lib/referenceImageQuality.js";

const objectStorageService = new ObjectStorageService();
const ALLOWED_DRESS_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_DRESS_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Validate an uploaded dress photo with the same reference-quality path as venue media (§5.3). */
async function validateDressMediaObjectKey(objectKey: string): Promise<void> {
  if (!objectKey.startsWith("/objects/uploads/")) {
    throw new Error("Dress photo is not a valid uploaded object.");
  }
  try {
    const file = await objectStorageService.getObjectEntityFile(objectKey);
    const [buffer] = await file.download();
    if (buffer.length > MAX_DRESS_UPLOAD_BYTES) {
      throw new Error("Dress photo is too large. Upload images up to 50MB.");
    }
    const metadata = await file.getMetadata().catch(() => null);
    const contentType =
      metadata?.contentType && metadata.contentType !== "application/octet-stream"
        ? metadata.contentType
        : mimeTypeFromObjectPath(objectKey);
    if (!ALLOWED_DRESS_IMAGE_TYPES.has(contentType)) {
      throw new Error("Dress photo must be a JPG, PNG, or WebP image.");
    }
    await assertReferenceImageQuality({
      buffer,
      label: "Dress photo",
      minEdgePx: MIN_REFERENCE_EDGE_PX,
      profile: "venue",
    });
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      throw new Error("Dress photo was not found. Upload it again.");
    }
    throw err;
  }
}
import {
  diffInventory,
  summarizeDiff,
  type DressRowInput,
  type ExistingDress,
  type MappedRows,
} from "../lib/inventoryImport.js";

const router: IRouter = Router();

type DressRow = typeof dressesTable.$inferSelect;

/** Shape a catalog row for the API, adding the try-on-ready flag. Never leaks organizationId. */
function toDressResponse(row: DressRow, tryOnReady: boolean) {
  return {
    id: row.id,
    sku: row.sku,
    designer: row.designer,
    styleName: row.styleName,
    silhouette: row.silhouette,
    neckline: row.neckline,
    sleeve: row.sleeve,
    trainLength: row.trainLength,
    fabric: row.fabric,
    color: row.color,
    sizeRange: row.sizeRange,
    priceCents: row.priceCents,
    isConsignment: row.isConsignment,
    status: row.status,
    shopIds: row.shopIds,
    tryOnReady,
    createdAt: row.createdAt,
  };
}

// GET /dresses. Only import, lookbook and legacy callers need all the rows.
router.get("/dresses", async (req, res): Promise<void> => {
  const ctx = await requireOrg(req, res);
  if (!ctx) return;
  const raw = req.query.tryOnReadyOnly;
  const parsed = ListDressesQueryParams.safeParse({
    ...req.query,
    tryOnReadyOnly: raw === "false" ? false : raw,
  });
  if (
    !parsed.success ||
    (parsed.data.page !== undefined && !Number.isInteger(parsed.data.page)) ||
    (raw !== undefined && raw !== "true" && raw !== "false")
  ) {
    res.status(400).json({ error: "Please check the catalog filters." });
    return;
  }
  const q = parsed.data;
  const org = ctx.org.id;
  const pageSize = 24;
  const front = sql<string | null>`(select m.object_key from dress_media m where m.dress_id=dresses.id
    and m.coverage='front' order by m.id limit 1)`;
  const sample = sql`coalesce(${front} like '/objects/starter-gowns/%',false)`;
  const ready = sql`${front} is not null`;
  const contains = (field: SQL, term: string) => sql`strpos(lower(${field}),lower(${term}::text))>0`;
  const d = dressesTable;
  const search = q.search?.trim();
  const scope = eq(d.organizationId, org);
  const where = and(
    scope,
    q.status ? eq(d.status, q.status) : undefined,
    search
      ? or(
          contains(sql`${d.styleName}`, search),
          contains(sql`${d.sku}`, search),
          contains(sql`${d.designer}`, search),
        )
      : undefined,
    q.silhouette ? sql`lower(${d.silhouette})=lower(${q.silhouette}::text)` : undefined,
    q.neckline ? sql`lower(${d.neckline})=lower(${q.neckline}::text)` : undefined,
    q.sleeve ? sql`lower(${d.sleeve})=lower(${q.sleeve}::text)` : undefined,
    q.sizeRange ? contains(sql`${d.sizeRange}`, q.sizeRange) : undefined,
    q.minPriceCents !== undefined ? gte(d.priceCents, q.minPriceCents) : undefined,
    q.maxPriceCents !== undefined ? lte(d.priceCents, q.maxPriceCents) : undefined,
    q.shopId !== undefined ? sql`${q.shopId}=any(${d.shopIds})` : undefined,
    q.tryOnReadyOnly ? ready : undefined,
  );
  const select = (condition: SQL | undefined) =>
    db
      .select({ ...getTableColumns(d), frontImageObjectKey: front })
      .from(d)
      .where(condition)
      .orderBy(desc(d.createdAt), desc(d.id));
  const format = (row: DressRow & { frontImageObjectKey: string | null }) => ({
    ...toDressResponse(row, !!row.frontImageObjectKey),
    frontImageObjectKey: row.frontImageObjectKey,
  });
  if (q.page === undefined) {
    res.json({ dresses: (await select(where)).map(format) });
    return;
  }
  const [rows, [summary], samples] = await Promise.all([
    select(where)
      .limit(pageSize)
      .offset(q.page * pageSize),
    db
      .select({
        total: sql<number>`count(*)::int`,
        missingFront: sql<number>`count(*) filter (where not (${ready}))::int`,
        ownGowns: sql<number>`count(*) filter (where not (${sample}))::int`,
        ownReady: sql<number>`count(*) filter (where ${ready} and not (${sample}) and status<>'discontinued')::int`,
        hasLookbook: sql<boolean>`exists(select from lookbooks where organization_id=${org} and status in ('active','exhausted') and expires_at>now())`,
        hasSlot: sql<boolean>`exists(select from retail_slots s join venues v on v.id=s.shop_id
        where v.organization_id=${org} and s.starts>now() and s.lead_id is null)`,
        published: sql<boolean>`exists(select from retail_stores st join lookbooks b on b.id=st.book_id and b.shop_id=st.shop_id
        where b.organization_id=${org} and b.status in ('active','exhausted') and b.expires_at>now())`,
      })
      .from(d)
      .where(where),
    select(and(scope, sample, ne(d.status, "discontinued"))).limit(2),
  ]);
  res.json({ dresses: rows.map(format), catalog: { ...summary, pageSize, samples: samples.map(format) } });
});

// POST /dresses — add a dress to the catalog (SKU unique per organization).
router.post("/dresses", async (req, res): Promise<void> => {
  if (!requireOwnerMutationOrigin(req, res)) return;
  const ctx = await requireOrg(req, res);
  if (!ctx) return;

  const parsed = CreateDressBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const body = parsed.data;
  const sku = body.sku.trim();
  const styleName = body.styleName.trim();
  if (!sku || !styleName) {
    res.status(400).json({ error: "SKU and style name are required" });
    return;
  }

  const [existing] = await db
    .select({ id: dressesTable.id })
    .from(dressesTable)
    .where(and(eq(dressesTable.organizationId, ctx.org.id), eq(dressesTable.sku, sku)))
    .limit(1);
  if (existing) {
    res.status(409).json({ error: `A dress with SKU ${sku} already exists in your catalog.` });
    return;
  }

  const [created] = await db
    .insert(dressesTable)
    .values({
      organizationId: ctx.org.id,
      sku,
      styleName,
      designer: body.designer ?? null,
      silhouette: body.silhouette ?? null,
      neckline: body.neckline ?? null,
      sleeve: body.sleeve ?? null,
      trainLength: body.trainLength ?? null,
      fabric: body.fabric ?? null,
      color: body.color ?? null,
      sizeRange: body.sizeRange ?? null,
      priceCents: body.priceCents ?? null,
      isConsignment: body.isConsignment ?? false,
      status: body.status ?? "in_stock",
      shopIds: body.shopIds ?? [],
    })
    .returning();

  // A freshly created dress has no media yet, so it is not try-on ready.
  res.status(201).json(toDressResponse(created!, false));
});

// POST /dresses/import — dry-run diff of a bulk import. Never writes.
router.post("/dresses/import", async (req, res): Promise<void> => {
  if (!requireOwnerMutationOrigin(req, res)) return;
  const ctx = await requireOrg(req, res);
  if (!ctx) return;

  const parsed = ImportDressesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  if (
    parsed.data.rows.length > 150 ||
    parsed.data.rows.length === 0 ||
    new Set(parsed.data.rows.map((r) => r.sku.trim().toLowerCase())).size !== parsed.data.rows.length ||
    parsed.data.rows.some(
      (r) =>
        !r.sku.trim() ||
        !r.styleName.trim() ||
        r.sku.length > 120 ||
        r.styleName.length > 200 ||
        (r.priceCents != null &&
          (!Number.isSafeInteger(r.priceCents) || r.priceCents < 0 || r.priceCents > 100000000)),
    )
  ) {
    res.status(400).json({ error: "Use 1–150 unique SKUs, valid prices and non-empty style names." });
    return;
  }
  // Rows already passed schema validation (sku + styleName required, status enum),
  // so every row is a valid candidate; the CSV path is where invalid rows arise.
  const mapped: MappedRows = {
    valid: parsed.data.rows.map((row): DressRowInput => ({
      sku: row.sku,
      styleName: row.styleName,
      designer: row.designer ?? null,
      silhouette: row.silhouette ?? null,
      neckline: row.neckline ?? null,
      sleeve: row.sleeve ?? null,
      trainLength: row.trainLength ?? null,
      fabric: row.fabric ?? null,
      color: row.color ?? null,
      sizeRange: row.sizeRange ?? null,
      priceCents: row.priceCents ?? null,
      status: row.status ?? "in_stock",
    })),
    invalid: [],
  };

  const existingRows = await db
    .select()
    .from(dressesTable)
    .where(eq(dressesTable.organizationId, ctx.org.id));
  const existing: ExistingDress[] = existingRows.map((row) => ({
    id: row.id,
    sku: row.sku,
    styleName: row.styleName,
    designer: row.designer,
    silhouette: row.silhouette,
    neckline: row.neckline,
    sleeve: row.sleeve,
    trainLength: row.trainLength,
    fabric: row.fabric,
    color: row.color,
    sizeRange: row.sizeRange,
    priceCents: row.priceCents,
    status: row.status as DressStatus,
  }));

  const diff = diffInventory(mapped, existing, { archiveMissing: parsed.data.archiveMissing ?? false });

  // Apply the diff transactionally when requested; otherwise it stays a dry run
  // that writes nothing. Every write is org-scoped (create carries the org id;
  // update/archive target ids already confirmed to belong to this org above).
  const apply = parsed.data.apply === true;
  if (apply && (diff.create.length > 0 || diff.update.length > 0 || diff.archive.length > 0)) {
    await db.transaction(async (tx) => {
      if (diff.create.length > 0) {
        await tx.insert(dressesTable).values(
          diff.create.map((row) => ({
            organizationId: ctx.org.id,
            sku: row.sku,
            styleName: row.styleName,
            designer: row.designer,
            silhouette: row.silhouette,
            neckline: row.neckline,
            sleeve: row.sleeve,
            trainLength: row.trainLength,
            fabric: row.fabric,
            color: row.color,
            sizeRange: row.sizeRange,
            priceCents: row.priceCents,
            status: row.status ?? "in_stock",
          })),
        );
      }
      for (const item of diff.update) {
        await tx
          .update(dressesTable)
          .set({
            styleName: item.next.styleName,
            designer: item.next.designer,
            silhouette: item.next.silhouette,
            neckline: item.next.neckline,
            sleeve: item.next.sleeve,
            trainLength: item.next.trainLength,
            fabric: item.next.fabric,
            color: item.next.color,
            sizeRange: item.next.sizeRange,
            priceCents: item.next.priceCents,
            status: item.next.status ?? "in_stock",
          })
          .where(and(eq(dressesTable.id, item.id), eq(dressesTable.organizationId, ctx.org.id)));
      }
      if (diff.archive.length > 0) {
        await tx
          .update(dressesTable)
          .set({ status: "discontinued" })
          .where(
            and(
              eq(dressesTable.organizationId, ctx.org.id),
              inArray(
                dressesTable.id,
                diff.archive.map((d) => d.id),
              ),
            ),
          );
      }
    });
  }

  res.json({
    summary: summarizeDiff(diff),
    applied: apply,
    createCount: diff.create.length,
    updateCount: diff.update.length,
    archiveCount: diff.archive.length,
    unchangedCount: diff.unchanged.length,
    invalidCount: diff.invalid.length,
    invalid: diff.invalid,
  });
});

// POST /dresses/:dressId/media — attach a coverage-tagged reference photo.
router.post("/dresses/:dressId/media", async (req, res): Promise<void> => {
  if (!requireOwnerMutationOrigin(req, res)) return;
  const ctx = await requireOrg(req, res);
  if (!ctx) return;

  const params = AddDressMediaParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = AddDressMediaBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  // The dress must be in the caller's catalog.
  const [dress] = await db
    .select({ id: dressesTable.id })
    .from(dressesTable)
    .where(and(eq(dressesTable.id, params.data.dressId), eq(dressesTable.organizationId, ctx.org.id)))
    .limit(1);
  if (!dress) {
    res.status(404).json({ error: "That dress isn't in your catalog." });
    return;
  }

  try {
    await validateDressMediaObjectKey(body.data.objectKey);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : "Dress photo is invalid. Upload a high-resolution JPG, PNG, or WebP image.",
    });
    return;
  }

  const [duplicate] = await db
    .select({ id: dressMediaTable.id })
    .from(dressMediaTable)
    .where(and(eq(dressMediaTable.dressId, dress.id), eq(dressMediaTable.objectKey, body.data.objectKey)))
    .limit(1);
  if (duplicate) {
    res.status(409).json({ error: "This photo is already attached to the dress." });
    return;
  }

  // The dress upload intent is scoped to a shop the org owns.
  const orgShops = await db
    .select({ id: venuesTable.id })
    .from(venuesTable)
    .where(eq(venuesTable.organizationId, ctx.org.id));
  const orgShopIds = orgShops.map((s) => s.id);
  if (orgShopIds.length === 0) {
    res.status(400).json({ error: "This upload is no longer valid. Upload the photo again." });
    return;
  }

  const media = await db.transaction(async (tx) => {
    const [intent] = await tx
      .update(uploadIntentsTable)
      .set({ consumedAt: new Date() })
      .where(
        and(
          eq(uploadIntentsTable.objectKey, body.data.objectKey),
          inArray(uploadIntentsTable.venueId, orgShopIds),
          eq(uploadIntentsTable.purpose, "dress"),
          isNull(uploadIntentsTable.consumedAt),
          gte(uploadIntentsTable.expiresAt, new Date()),
        ),
      )
      .returning({ id: uploadIntentsTable.id });
    if (!intent) return null;

    const [created] = await tx
      .insert(dressMediaTable)
      .values({
        dressId: dress.id,
        objectKey: body.data.objectKey,
        coverage: body.data.coverage,
        displayOrder: body.data.displayOrder ?? 0,
      })
      .returning();
    return created ?? null;
  });

  if (!media) {
    res.status(409).json({ error: "This upload was already used. Upload the photo again." });
    return;
  }

  res.status(201).json(media);
});

export default router;
