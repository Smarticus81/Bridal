import { createHmac } from "node:crypto";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import type { Request } from "express";

function normalizeIp(value: string | undefined): string | null {
  const ip = value?.trim();
  if (!ip) return null;
  if (ip.startsWith("::ffff:")) return ip.slice("::ffff:".length);
  return ip;
}

export function clientKey(req: Request): string {
  return normalizeIp(req.ip) ?? normalizeIp(req.socket.remoteAddress) ?? "unknown";
}

interface RateBucket {
  count: number;
  resetAt: number;
  pendingPhotos?: Set<string>;
}

const rateBuckets = new Map<string, RateBucket>();
let lastPruneAt = 0;

function pruneExpiredBuckets(now: number): void {
  if (now - lastPruneAt < 60_000 && rateBuckets.size < 10_000) return;
  lastPruneAt = now;
  for (const [key, bucket] of rateBuckets) {
    if (bucket.resetAt < now) rateBuckets.delete(key);
  }
}

function takeSlot(key: string, limit: number, windowMs: number): RateBucket | undefined {
  const now = Date.now();
  pruneExpiredBuckets(now);
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt < now) {
    const bucket = { count: 1, resetAt: now + windowMs };
    rateBuckets.set(key, bucket);
    return bucket;
  }
  if (existing.count >= limit) return undefined;
  existing.count += 1;
  return existing;
}

function shared() {
  return process.env.DATABASE_SCHEMA === "aislework";
}
function digest(value: string) {
  return createHmac("sha256", process.env.SESSION_SECRET!).update(value).digest("hex");
}

// All replicas update one row per time window. Persist only keyed hashes.
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  if (!shared()) return Boolean(takeSlot(key, limit, windowMs));
  const window = sql`now()+${windowMs}::int*interval '1 millisecond'`;
  const result = await db.execute(sql`
    insert into request_limits as r(bucket,expires_at,requests) values(${digest(key)},${window},1)
    on conflict(bucket) do update set
      requests=case when r.expires_at<=now() then 1 else r.requests+1 end,
      uploads=case when r.expires_at<=now() then '{}'::text[] else r.uploads end,
      expires_at=case when r.expires_at<=now() then excluded.expires_at else r.expires_at end
    where r.expires_at<=now() or r.requests<${limit} returning 1`);
  return result.rows.length === 1;
}

// Only outstanding URLs use slots. A funded fitting releases its slot immediately.
export async function reserveUploadSlot(address: string) {
  const key = "upload:" + address;
  if (!(await rateLimit(key, 120, 3600000))) return;
  return async (objectKey: string) => {
    if (shared()) {
      await db.execute(sql`update request_limits set uploads=array_append(uploads,${digest(objectKey)}::text)
        where bucket=${digest(key)} and expires_at>now()`);
    } else {
      const bucket = rateBuckets.get(key);
      if (bucket) (bucket.pendingPhotos ??= new Set()).add(objectKey);
    }
  };
}
export async function releaseSubmittedPhoto(address: string, objectKey: string) {
  const key = "upload:" + address;
  if (shared()) {
    const id = digest(objectKey);
    await db.execute(sql`update request_limits set requests=greatest(requests-1,0), uploads=array_remove(uploads,${id}::text)
      where bucket=${digest(key)} and ${id}=any(uploads)`);
    return;
  }
  const bucket = rateBuckets.get(key);
  if (bucket?.pendingPhotos?.delete(objectKey)) bucket.count--;
}
