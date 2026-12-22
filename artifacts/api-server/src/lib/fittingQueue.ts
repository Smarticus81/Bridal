import { randomUUID } from "node:crypto";
import { db, generatedAssetsTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { refundCreditsForSession } from "./credits.js";
import { logger } from "./logger.js";
import { ObjectStorageService } from "./objectStorage.js";

export type Job = {
  session_id: number;
  dress_id: number | null;
  org_id: number;
  attempts: number;
  lease_id: string;
  candidate_key: string | null;
  wait_ms: number;
};
export type Render = {
  objectKey: string;
  model: string;
  attempts: number;
  report: Record<string, unknown>;
};
export class FittingRejected extends Error {}
export class LostLease extends Error {}
const storage = new ObjectStorageService();

// Rotate boutiques by last dispatch time. Each claim is one atomic statement.
// Avoid holding a database connection while waiting on storage or generation.
export async function claimJob() {
  const result = await db.execute<Job>(sql`
    with eligible as (
      select j.session_id from fitting_jobs j
      where (j.state='queued' and j.due_at<=now()) or (j.state='running' and j.lease_until<=now())
      order by (select t.started_at from fitting_jobs t where t.org_id=j.org_id and t.started_at is not null
                order by t.started_at desc limit 1) asc nulls first, j.due_at, j.session_id
      limit 1 for update of j skip locked
    )
    update fitting_jobs j set state='running',started_at=now(),lease_id=${randomUUID()}::uuid,
      lease_until=now()+interval '90 seconds',attempts=attempts+1
    from eligible where j.session_id=eligible.session_id
    returning j.session_id,j.org_id,j.dress_id,j.attempts,j.lease_id,j.candidate_key,
    floor(extract(epoch from (now()-j.queued_at))*1000)::float8 as wait_ms`);
  return result.rows[0];
}

export async function reserveOutput(job: Job, key: string) {
  await db.transaction(async (tx) => {
    const held = await tx.execute(sql`update fitting_jobs set candidate_key=${key}
      where session_id=${job.session_id} and lease_id=${job.lease_id} and state='running'
      and lease_until>now() returning 1`);
    if (!held.rows.length) throw new LostLease();
    // Persist this before the PUT. Even a process killed during upload leaves a cleanup record.
    await tx.execute(
      sql`insert into storage_cleanup(object_key,due_at) values(${key},now()+interval '30 minutes')`,
    );
  });
}

export async function finishJob(job: Job, result: Render) {
  const id = job.session_id;
  await db.transaction(async (tx) => {
    const held = await tx.execute(sql`update fitting_jobs set state='delivered',finished_at=now(),
      lease_id=null,lease_until=null,model=${result.model},renders=${result.attempts},failure=null,candidate_key=null
      where session_id=${id} and lease_id=${job.lease_id} and lease_until>now()
        and candidate_key=${result.objectKey} returning 1`);
    if (!held.rows.length) throw new LostLease();
    const valid =
      await tx.execute(sql`select c.id from consent_records c join lookbooks b on b.id=c.lookbook_id
      where c.session_id=${id} and c.affirmative and c.purged_at is null and c.revoked_at is null
      and c.retention_expires_at>now() and b.status not in ('expired','revoked') and b.expires_at>now()
      and b.organization_id=${job.org_id} for update of c,b`);
    if (!valid.rows.length) throw new FittingRejected("This fitting has closed.");
    const done = await tx.execute(sql`update couple_sessions set status='ready',completed_at=now()
      where id=${id} and status='processing' returning 1`);
    if (!done.rows.length) throw new LostLease();
    await tx.insert(generatedAssetsTable).values({
      sessionId: id,
      objectKey: result.objectKey,
      assetType: "image",
      displayOrder: 1,
      generationModel: result.model,
      generationAttempts: result.attempts,
      qualityReport: result.report,
    });
    await tx.execute(sql`delete from storage_cleanup where object_key=${result.objectKey}`);
    await tx.execute(sql`insert into retail_outbox(room_id,purpose,due_at) select r.id,'confirm',now()
      from retail_rooms r join retail_looks l on l.room_id=r.id
      where l.session_id=${id} and r.email_consent is not null on conflict do nothing`);
  });
}

export async function runClaim(job: Job, render: (job: Job) => Promise<Render>, deadlineMs = 900_000) {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Expiry settles the claim. Any renderer still in flight loses its lease, so
  // neither late publication nor a second debit is possible.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new FittingRejected("This fitting timed out. Please try again.")),
      deadlineMs,
    );
  });
  const id = job.session_id;
  const heartbeat = setInterval(() => {
    void db
      .execute(
        sql`update fitting_jobs set lease_until=now()+interval '90 seconds'
      where session_id=${id} and lease_id=${job.lease_id} and lease_until>now()`,
      )
      .catch(() => logger.warn({ id }, "Fitting lease refresh unavailable"));
  }, 25000);
  try {
    if (job.attempts > 3) throw new FittingRejected("The fitting was interrupted. Please try again.");
    const result = await Promise.race([render(job), deadline]);
    await finishJob(job, result);
    logger.info(
      {
        id,
        attempts: job.attempts,
        waitMs: job.wait_ms,
        renderMs: Date.now() - started,
        renders: result.attempts,
        model: result.model,
      },
      "Fitting delivered",
    );
  } catch (err) {
    if (err instanceof LostLease) return;
    const permanent = err instanceof FittingRejected;
    if (!permanent && job.attempts < 3) {
      await db.execute(sql`update fitting_jobs set state='queued',lease_id=null,lease_until=null,
        failure='provider',due_at=now()+${job.attempts * 10}::int*interval '1 second'
        where session_id=${id} and lease_id=${job.lease_id}`);
      logger.warn({ id, attempt: job.attempts }, "Fitting rescheduled");
      return;
    }
    const message = permanent ? err.message : "Your fitting could not finish. Please try again.";
    const refunded = await refundCreditsForSession(id, message, job.lease_id);
    if (refunded)
      logger.warn(
        {
          id,
          attempt: job.attempts,
          reason: permanent ? "review" : "provider",
        },
        "Fitting refunded",
      );
  } finally {
    clearInterval(heartbeat);
    clearTimeout(timer);
  }
}

async function maintenance() {
  await db.execute(sql`delete from request_limits where expires_at<=now()`);
  await db.execute(sql`delete from worker_health where seen_at<now()-interval '1 hour'`);
  const due = await db.execute<{ object_key: string }>(sql`with due as (
      select object_key from storage_cleanup where due_at<=now() order by due_at limit 20 for update skip locked
    ) update storage_cleanup s set due_at=now()+interval '10 minutes',attempts=attempts+1 from due
    where s.object_key=due.object_key returning s.object_key`);
  for (const { object_key: key } of due.rows) {
    try {
      await storage.deleteObjectEntity(key);
      await db.execute(sql`delete from storage_cleanup where object_key=${key}`);
    } catch {
      logger.warn("Private file deletion pending");
    }
  }
}

export function startFittingWorker(render: (job: Job) => Promise<Render>) {
  const worker = randomUUID();
  const capacity = Math.max(1, Math.min(8, Math.floor(Number(process.env.FITTING_CONCURRENCY) || 2)));
  let running = 0,
    polling = false,
    draining = false;
  async function tick() {
    if (polling || draining) return;
    polling = true;
    try {
      while (running < capacity && !draining) {
        const job = await claimJob();
        if (!job) break;
        running++;
        void runClaim(job, render)
          .catch(() => logger.error("Fitting settlement failed. Lease recovery scheduled."))
          .finally(() => {
            running--;
            if (!draining) void tick();
          });
      }
    } catch {
      logger.error("Fitting dispatch temporarily unavailable");
    } finally {
      polling = false;
    }
  }
  const pulse = () =>
    db
      .execute(
        sql`insert into worker_health(worker_id,working) values(${worker},${running})
    on conflict(worker_id) do update set seen_at=now(),working=excluded.working`,
      )
      .catch(() => logger.error("Fitting heartbeat unavailable"));
  void pulse();
  void tick();
  const poll = setInterval(() => void tick(), 2000);
  const health = setInterval(() => void pulse(), 10000);
  const clean = setInterval(
    () => void maintenance().catch(() => logger.error("Queue maintenance unavailable")),
    60000,
  );
  return () => {
    draining = true;
    clearInterval(poll);
    clearInterval(health);
    clearInterval(clean);
  };
}
