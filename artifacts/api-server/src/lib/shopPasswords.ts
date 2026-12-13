import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, organizationsTable } from "@workspace/db";
import { digest, firstLocation, sessionLifetime } from "./shopAuth.js";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// scrypt N=2^15, r=8, p=3. Bound concurrent memory use on the web worker.
// A versioned prefix lets a future release upgrade the work factor.
const format = "scrypt-v1";
const dummy = [format, "0".repeat(32), "0".repeat(64)].join("$");
let inFlight = 0;
export class PasswordServiceBusy extends Error {}

async function derive(password: string, salt: string): Promise<Buffer> {
  if (inFlight >= 3) throw new PasswordServiceBusy();
  inFlight++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(
        password.normalize("NFC"),
        Buffer.from(salt, "hex"),
        32,
        { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 },
        (err, value) => (err ? reject(err) : resolve(value)),
      );
    });
  } finally {
    inFlight--;
  }
}

// 192 random bits. Recovery must survive session-signing secret rotation.
function recoveryHash(key: string) {
  return createHash("sha256")
    .update("shop-recovery:" + key)
    .digest("hex");
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return [format, salt, (await derive(password, salt)).toString("hex")].join("$");
}

async function issueSession(tx: Transaction, id: number, email: string) {
  const session = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + sessionLifetime).toISOString();
  await tx.execute(sql`
    INSERT INTO owner_sessions (session_hash, credential_id, owner_email, expires_at)
    VALUES (${digest("session", session)}, ${id}, ${email}, ${expires})`);
  return session;
}

export async function createAccount(name: string, email: string, password: string) {
  const hash = await hashPassword(password);
  const recoveryKey = randomBytes(24).toString("base64url");
  return db.transaction(async (tx) => {
    const [org] = await tx
      .insert(organizationsTable)
      .values({ clerkOrgId: "shop:" + randomUUID(), name })
      .returning();
    // A unique constraint rolls back this entire transaction on a duplicate,
    // including the trial balance. Never search for or adopt an org by email.
    const {
      rows: [credential],
    } = await tx.execute<{ id: number }>(sql`
      INSERT INTO owner_credentials (organization_id, owner_email, password_hash, recovery_hash)
      VALUES (${org.id}, ${email}, ${hash}, ${recoveryHash(recoveryKey)}) RETURNING id`);
    await firstLocation(tx, org, email, false);
    return { session: await issueSession(tx, credential.id, email), recoveryKey };
  });
}

export async function signInAccount(email: string, password: string) {
  const {
    rows: [account],
  } = await db.execute<{ id: number; password_hash: string }>(sql`
    SELECT id, password_hash FROM owner_credentials WHERE owner_email = ${email}`);
  const [version, salt, expected] = (account?.password_hash ?? dummy).split("$");
  const match = timingSafeEqual(await derive(password, salt), Buffer.from(expected, "hex"));
  if (!match || !account || version !== format) return null;
  return db.transaction(async (tx) => {
    // Avoid issuing a session after a concurrent password reset.
    const { rows } = await tx.execute(sql`
      SELECT id FROM owner_credentials
      WHERE id = ${account.id} AND password_hash = ${account.password_hash} FOR UPDATE`);
    return rows.length ? issueSession(tx, account.id, email) : null;
  });
}

export async function resetAccount(email: string, password: string, oldKey: string) {
  const hash = await hashPassword(password);
  const recoveryKey = randomBytes(24).toString("base64url");
  return db.transaction(async (tx) => {
    const {
      rows: [account],
    } = await tx.execute<{ id: number }>(sql`
      UPDATE owner_credentials SET password_hash = ${hash},
        recovery_hash = ${recoveryHash(recoveryKey)}, updated_at = now()
      WHERE owner_email = ${email} AND recovery_hash = ${recoveryHash(oldKey)} RETURNING id`);
    if (!account) return null;
    await tx.execute(sql`UPDATE owner_sessions SET revoked = true WHERE credential_id = ${account.id}`);
    return { session: await issueSession(tx, account.id, email), recoveryKey };
  });
}
