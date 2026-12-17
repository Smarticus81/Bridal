import { Router, type IRouter } from "express";
import { HealthCheckResponse, ReadinessCheckResponse } from "@workspace/api-zod";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { validateProductionEnvironment } from "../lib/envValidation.js";
import { clerkDomainMismatch, clerkFrontendApiOrigin } from "../lib/clerkEnv.js";
import { shopAuthEnabled } from "../lib/shopAuth.js";
import { clerkEnabled, clerkPublishableKey } from "../lib/orgAuth.js";
import { getAppBaseUrl } from "../lib/appUrl.js";
import { isStripeConfigured, offers } from "../lib/stripe.js";
import { configuredImageModels, supportsPrimary, supportsReferences } from "../lib/imageModels.js";
import { checkFfmpegAvailable } from "../lib/motionReel.js";
import { missingRequiredDatabaseSchema } from "../lib/databaseReadiness.js";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

function hasValue(key: string): boolean {
  return Boolean(process.env[key]?.trim());
}

function storageConfigured(): boolean {
  const hasSupabase = hasValue("SUPABASE_URL") && hasValue("SUPABASE_SERVICE_ROLE_KEY");
  const hasGcs = hasValue("PRIVATE_OBJECT_DIR") && hasValue("PUBLIC_OBJECT_SEARCH_PATHS");
  return hasSupabase || hasGcs;
}

function productionImageModelChainReady(): boolean {
  const models = configuredImageModels();
  return supportsPrimary(models[0]) && models.every(supportsReferences);
}

router.get("/readyz", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  const checks: Record<string, "ok" | "degraded"> = {
    env: validateProductionEnvironment().length === 0 ? "ok" : "degraded",
    auth: "degraded",
    database: "degraded",
    storage: storageConfigured() ? "ok" : "degraded",
    ai: hasValue("GOOGLE_AI_API_KEY") || hasValue("GEMINI_API_KEY") ? "ok" : "degraded",
    billing: isStripeConfigured() ? "ok" : "degraded",
    email: hasValue("RESEND_API_KEY") && hasValue("EMAIL_FROM") ? "ok" : "degraded",
    qualityGate: (process.env.GALLERY_QUALITY_GATE ?? "on").toLowerCase() === "off" ? "degraded" : "ok",
    imageModel: productionImageModelChainReady() ? "ok" : "degraded",
    ffmpeg: "degraded",
  };

  try {
    if (!process.env.DATABASE_URL) throw new Error("Database is not configured");
    await db.execute(sql`select 1`);
    if (process.env.DATABASE_SCHEMA === "aislework") {
      const snapshot = await db.execute(sql`select 1 from worker_health
        where seen_at>now()-interval '60 seconds'
        and not exists(select 1 from fitting_jobs where state='queued' and due_at<now()-interval '10 minutes')
        and exists(select 1 from information_schema.columns where table_schema='aislework'
          and table_name='organizations' and column_name='pack_credits') and to_regclass('aislework.service_incidents') is not null
        and exists(select from information_schema.columns where table_schema='aislework'
          and table_name='retail_slots' and column_name='fitting_room') limit 1`);
      checks.fittings = snapshot.rows.length ? "ok" : "degraded";
      if (_req.query.scope === "operations") {
        // Keep incident history separate from deployment routing. Return
        // health signals only, never counts, customer data or provider errors.
        const { rows } = await db.execute<Record<string, boolean>>(sql`select
          not exists(select from fitting_jobs where state='running' and
            (lease_until<now()-interval '2 minutes' or started_at<now()-interval '16 minutes')) as leases,
          not exists(select from fitting_jobs j join couple_sessions s on j.session_id=s.id
            where (j.state='refunded' and j.finished_at>now()-interval '7 days' and
              (s.credits_charged<>0 or (select count(*) from credit_transactions t
               where t.session_id=j.session_id and t.reason='session_refund')<>1))
            or (j.state in ('queued','running') and j.queued_at<now()-interval '30 minutes')) as refunds,
          not exists(select from fitting_jobs where state='refunded' and failure is distinct from 'Fitting withdrawn' and finished_at>now()-interval '30 minutes') as renders,
          not exists(select from service_incidents where last_seen>now()-interval '30 minutes') as webhooks,
          not exists(select from retail_outbox where sent_at is null and attempts>=5 and
            due_at>now()-interval '1 hour') as reminders,
          not exists(select from storage_cleanup where attempts>=3) as erasure`);
        if (!rows[0]) throw new Error("No service status");
        for (const [name, healthy] of Object.entries(rows[0])) checks[name] = healthy ? "ok" : "degraded";
      }
    }
    const missingSchema = await missingRequiredDatabaseSchema();
    checks.database = missingSchema.length === 0 ? "ok" : "degraded";
  } catch {
    checks.database = "degraded";
  }

  if (_req.query.scope === "operations" && isStripeConfigured()) {
    checks.billing = (await offers?.ready()) ? "ok" : "degraded";
  }

  const clerkReady =
    clerkEnabled() &&
    clerkFrontendApiOrigin() &&
    !clerkDomainMismatch({ APP_BASE_URL: getAppBaseUrl() }) &&
    (process.env.NODE_ENV !== "production" ||
      (process.env.CLERK_SECRET_KEY?.startsWith("sk_live_") && clerkPublishableKey().startsWith("pk_live_")));
  if (checks.database === "ok" && (clerkReady || shopAuthEnabled())) checks.auth = "ok";
  checks.ffmpeg = (await checkFfmpegAvailable()) ? "ok" : "degraded";

  const status = Object.values(checks).every((check) => check === "ok") ? "ok" : "degraded";
  const data = ReadinessCheckResponse.parse({
    status,
    checks,
  });
  res.status(status === "ok" ? 200 : 503).json(data);
});

export default router;
