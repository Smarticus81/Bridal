import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import type { db } from "@workspace/db";
import { dressesTable, dressMediaTable } from "@workspace/db/schema";

const gowns = [
  {
    sku: "GL-SAMPLE-01",
    styleName: "Linden",
    silhouette: "A-line",
    neckline: "Square",
    fabric: "Satin with floral lace appliqué",
    color: "Ivory",
    file: "linden.jpg",
  },
  {
    sku: "GL-SAMPLE-02",
    styleName: "Faye",
    silhouette: "Sheath",
    neckline: "One shoulder",
    fabric: "Draped crepe",
    color: "White",
    file: "faye.webp",
  },
] as const;

// Called only while creating the first location, in its transaction. Each
// catalog has its own media keys so lookbook access stays scoped to the SKU.
export async function seedStarterGowns(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  organizationId: number,
  shopId: number,
) {
  if (process.env.GLIMPSE_STARTER_GOWNS === "false") return;
  const [existing] = await tx
    .select({ id: dressesTable.id })
    .from(dressesTable)
    .where(eq(dressesTable.organizationId, organizationId))
    .limit(1);
  if (existing) return;

  for (const { file, ...gown } of gowns) {
    const [dress] = await tx
      .insert(dressesTable)
      .values({
        ...gown,
        organizationId,
        shopIds: [shopId],
        designer: "Glimpse sample",
        sleeve: "Sleeveless",
        status: "special_order",
      })
      .onConflictDoNothing({ target: [dressesTable.organizationId, dressesTable.sku] })
      .returning({ id: dressesTable.id });
    if (dress) {
      await tx.insert(dressMediaTable).values({
        dressId: dress.id,
        coverage: "front",
        objectKey: `/objects/starter-gowns/${dress.id}/${file}`,
      });
    }
  }
}

// Only resolve bundled filenames. The rollout flag must never break existing books.
export async function readStarterGown(key: string) {
  const match = /^\/objects\/starter-gowns\/[1-9]\d*\/([a-z]+\.[a-z]+)$/.exec(key);
  const gown = gowns.find((entry) => entry.file === match?.[1]);
  if (!gown) return null;
  return readFile(new URL(`./starter-gowns/${gown.file}`, import.meta.url));
}
