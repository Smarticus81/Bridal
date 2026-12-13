import { db, uploadIntentsTable } from "@workspace/db";
import { and, eq, isNull, lt } from "drizzle-orm";

/** Recheck after the batch scan. Skip work another worker or checkout has
 * locked, and retain the intent for retry if storage deletion fails. */
export async function deleteExpiredUpload(
  id: number,
  deleteObject: (key: string) => Promise<void>,
): Promise<boolean> {
  return db.transaction(async tx => {
    const [intent] = await tx.select({ objectKey: uploadIntentsTable.objectKey })
      .from(uploadIntentsTable)
      .where(and(
        eq(uploadIntentsTable.id, id),
        isNull(uploadIntentsTable.consumedAt),
        lt(uploadIntentsTable.expiresAt, new Date()),
      ))
      .for("update", { skipLocked: true });
    if (!intent) return false;
    await deleteObject(intent.objectKey);
    await tx.delete(uploadIntentsTable).where(eq(uploadIntentsTable.id, id));
    return true;
  });
}
