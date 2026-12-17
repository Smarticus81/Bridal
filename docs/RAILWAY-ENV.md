# Railway environment variables

Grounded in the production startup guard (`artifacts/api-server/src/lib/envValidation.ts`),
`/api/readyz`, and every `process.env.*` the code reads. Set these in
**Railway → your service → Variables**. The deploy runs the `Dockerfile`
(`railway.toml`), which sets `NODE_ENV=production` and installs `ffmpeg`.

Generate separate upload and session secrets with `pnpm run generate:secrets`.
Use the Bridal service's private database role. On the shared glimpse Stripe
account, use the Bridal endpoint signing secret. Keep other products' webhooks
in place. Store credentials only in the service's secret settings.

## 1. Required for full production readiness

Missing values no longer crash the boot: the server starts in **setup mode**
(the SPA serves, unconfigured subsystems answer 503, and `/api/readyz` stays
503 until every check passes). With only `PORT`, the public studio and sample fitting are available. Database workers start when `DATABASE_URL` is set. Set `STRICT_PRODUCTION_BOOT=1` to restore the
hard crash-on-incomplete-env guard for the final launch cutover.

| Variable | Notes |
|---|---|
| `PORT` | Railway injects it; Dockerfile defaults `5000`. Must be a positive integer. |
| `DATABASE_URL` | Use the `aislework_api` login on the Supabase session pooler over verified TLS. |
| `DATABASE_SCHEMA` | Use `aislework` for private shop accounts. |
| `DATABASE_CA_CERT` | Supply the trusted CA bundle when the pooler requires it. |
| `SHOP_AUTH_PROVIDER` | Use `password` for direct signup with recovery keys. See below for other installations. |
| `UPLOAD_TOKEN_SECRET` | Long random string. |
| `SESSION_SECRET` | Long random string (different from the above). |
| `SUPABASE_URL` | `https://<project>.supabase.co` (not the placeholder). |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service-role key. |
| `GOOGLE_AI_API_KEY` | Gemini key (or `GEMINI_API_KEY`). Powers generation + the quality judge. |
| `STRIPE_SECRET_KEY` | Must be a **live** `sk_live_…` key in production. |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` for `POST /api/billing/webhook`. |
| `STRIPE_PRICE_STARTER_MONTHLY` | Real `price_…` id (not a placeholder label). |
| `STRIPE_PRICE_GROWTH_MONTHLY` | Real `price_…` id. |
| `STRIPE_PRICE_CREDIT_PACK_10` | Real `price_…` id. |
| `RESEND_API_KEY` | `re_…`. |
| `EMAIL_FROM` | Verified sender, e.g. `veil <noreply@yourdomain.com>` — **not** `onboarding@resend.dev`. |
| `APP_BASE_URL` | Public https URL for emails/share links, e.g. `https://<svc>.up.railway.app`. Can be omitted **only** if `RAILWAY_PUBLIC_DOMAIN` is present (Railway sets it). |

*Storage alternative:* instead of the two `SUPABASE_*` storage vars you may set
`PRIVATE_OBJECT_DIR` + `PUBLIC_OBJECT_SEARCH_PATHS` (GCS). One pair is required.

## 2. AI model chain — production defaults; the guard rejects weaker values

The defaults are Nano Banana 3 for rendering and Gemini 4 Carbon for photo and output review. The service also supports `gemini-3.8-flash` for review. The first quality retry lets the primary renderer apply corrections. Further quality retries rotate through the configured alternatives, with identical checks for every renderer. Production validation checks the model chain, quality thresholds, retries, image resolution and API version. The public readiness endpoint reports configuration problems during setup.

```
GEMINI_IMAGE_MODEL=gemini-nano-banana-3
GEMINI_IMAGE_FALLBACK_MODELS=gemini-3-pro-image,gemini-nano-banana-2.1
GEMINI_QUALITY_MODEL=gemini-4-carbon
GEMINI_IMAGE_SIZE=2K                       # one of 1K, 2K, 4K
GENERATED_IMAGE_MIN_EDGE_PX=1024           # >= 1024
GENERATED_IMAGE_MIN_CONTRAST=8             # >= 8
GENERATED_IMAGE_MIN_SHARPNESS=6            # >= 6
GALLERY_FRAME_ATTEMPTS=4                   # >= 4
GALLERY_QUALITY_GATE=on
GALLERY_MIN_LIKENESS_SCORE=0.82
GALLERY_MIN_PARTNER_LIKENESS_SCORE=0.78
GALLERY_MIN_VENUE_SCORE=0.80
GALLERY_MIN_COMPOSITION_SCORE=0.74
```

**Bridal garment-fidelity gate** (default to the target; the guard refuses lower):

```
TRYON_QUALITY_GATE=on
TRYON_MIN_LIKENESS_SCORE=0.82
TRYON_MIN_GARMENT_SCORE=0.88               # garment fidelity — never lower
TRYON_MIN_BODY_PROPORTION_SCORE=0.85       # non-negotiable
TRYON_MIN_COMPOSITION_SCORE=0.74
```

## 3. Storage buckets

```
SUPABASE_STORAGE_BUCKET=<your private bucket>   # create it; `pnpm run setup:storage` provisions it
SUPABASE_PUBLIC_BUCKET=<your public bucket>
```

## 4. Shop sign-in

The Bridal service uses `SHOP_AUTH_PROVIDER=password`. A shop owner registers
at `/create-venue`, saves the single-use recovery key and enters the workspace.
The login email is unverified and cannot be used to claim another shop.
Registration works without outbound email. Email delivery and billing are
separate readiness checks.

For a fresh installation, follow [the private shop migration steps](production-readiness.md#install-private-shop-accounts)
before the first signup. Keep the provider stable once accounts exist.
The `email` provider requires a working Resend sender. Existing Clerk installations
require their registered domain, Organizations, a live key pair and the signing
secret for `/api/webhooks/clerk`. Never use Clerk test credentials in production.

## 5. Optional tuning (safe defaults; leave unset unless needed)

```
# NODE_ENV=production            # Dockerfile already sets this
# LOG_LEVEL=info
# FFMPEG_PATH=/usr/bin/ffmpeg    # ffmpeg is on PATH via the Dockerfile; leave unset
# GEMINI_API_BASE_URL=https://generativelanguage.googleapis.com/v1beta   # must be v1beta if set
# STALE_PROCESSING_SESSION_MINUTES=90
# UPLOAD_INTENT_CLEANUP_BATCH_SIZE=100
# OWNER_AUTH_CLEANUP_BATCH_SIZE=500
# GALLERY_FLOOR_LIKENESS_SCORE / _PARTNER_ / _VENUE_ / _COMPOSITION_   # best-effort floors
# TRYON_FLOOR_LIKENESS_SCORE / TRYON_FLOOR_GARMENT_SCORE / TRYON_FLOOR_COMPOSITION_SCORE
```

Railway provides `RAILWAY_PUBLIC_DOMAIN` / `RAILWAY_STATIC_URL` automatically —
the app falls back to them for `APP_BASE_URL` when it's unset.

## First deploy

1. Confirm the schema, login role and storage buckets are provisioned. Keep private shop tables outside the Supabase Data API. Skip migrations already applied.
2. Configure the variables above. Deploy with the repository Dockerfile.
3. Point the Bridal Stripe endpoint at `https://<host>/api/billing/webhook`.
4. Check both `/api/healthz` and `/api/readyz`. Liveness alone does not verify checkout, email or fitting quality. Verify signup, private uploads, fitting requests, billing and sender delivery separately.

The service checks for unclaimed uploads at startup and every 15 minutes.
Unused upload intents expire after 24 hours. The cleanup worker locks and
rechecks each intent, skips claimed photos, and retries failed deletions.
A submitted photo follows its consent record's retention policy.

## Bridal fitting verification

From the repository root, run `pnpm run tryon:qa` with the Bridal Gemini key. It sends the included synthetic adult subject and synthetic gown through photo review, image generation and garment review. It records model, attempts, elapsed time, input fingerprints, final JPEG and scores under `qa-output/tryon/`. It consumes provider usage and does not debit a boutique account. The public sample is a separately generated illustration.

For a single paid attempt, use `pnpm run tryon:qa -- --single`. A rejected synthetic result writes a private `rejected.jpg` and report in the ignored QA directory and exits with an error. The browser flow never saves rejected images.

Gemini compares five features each for facial likeness, garment detail, body proportions and composition. The server assigns one point for a match, half for a cosmetic variation and zero for a mismatch or uncertainty. It divides each total by five and applies that axis's minimum. Any mismatch, uncertain feature, integrity failure or reviewer veto blocks publication regardless of score. Compare the feature codes in the report to the source photos. These are checklist scores, not calibrated probabilities.

The browser starts a render at `POST /api/try/{lookbookToken}/jobs` and polls the returned private session. The original synchronous endpoint is also supported. Each completed look consumes one credit. A render failure releases the reservation, and a below-target image stays out of the bride’s gallery. Each replica serves the frontend and runs generation in separate worker processes.

## Capacity and rollout

The service uses two replicas. Each replica keeps a worker warm and can start another when jobs are waiting. `FITTING_WORKERS` sets the maximum per replica (default 2, range 1–4). `FITTING_CONCURRENCY` sets the number of simultaneous render jobs per worker (default 2, range 1–8). The queue persists in PostgreSQL. Each worker renews its lease while rendering. A lost lease can be reclaimed after 90 seconds, and the previous worker cannot publish or issue a second refund.

At the defaults the database pools can use up to 12 connections, excluding rollout overlap. Check the application role and pooler limits, memory, provider quotas, cost and local failure recovery before changing these settings. Theoretical worker concurrency is not a throughput measurement.

Configure routing to check `/api/readyz`. Check recent errors separately at `/api/readyz?scope=operations` and follow the [release and recovery runbook](bridal-release.md). The integration tests cover failure handling and credit accounting. The synthetic fitting command alone does not establish retail acceptance.
