# Glimpse production readiness

For the current Glimpse Bridal application, use [Bridal release and recovery](bridal-release.md) and [Shop operations](retail-operations.md). See [Install private shop accounts](#install-private-shop-accounts) for provisioning. The runtime and gallery quality gates on this page describe the earlier venue gallery. Its public schema and gallery evidence are separate from the private Bridal installation. Pass `--legacy-gallery` to the verifier only when checking that earlier system.

## Build Gate

```bash
pnpm install
pnpm run smoke:security
pnpm run test:shop-onboarding
pnpm run typecheck
pnpm run build
```

## Runtime Gate

For the legacy public schema, first run `supabase/production-v1-preflight.sql` in
the Supabase SQL editor. Every `row_count` should be `0` before applying the V1
schema contract because production now requires venue owner emails, couple
emails, share tokens, venue media coverage metadata, and unique generated
gallery asset slots.

Set real production environment variables, then run:

```bash
pnpm run verify:production
```

The command checks:

- production environment policy with `NODE_ENV=production`
- generated API and web app build artifacts
- source-contract smoke tests for gallery-only flow, owner auth, protected
  storage, billing-event idempotency, quality thresholds, and generated asset visibility
- ffmpeg availability for the branded motion reel, either locally or through the
  Railway Dockerfile deployment image
- saved live gallery QA evidence from real consented references, including an
  automated passing `quality-report.json` with input SHA-256 fingerprints and
  manual acceptance marker
- migrated database tables, columns, non-null constraints, and critical unique
  indexes for uploads, owner sessions, generated gallery metadata, and billing
  webhook idempotency

After deployment, verify the live app:

```bash
pnpm run verify:production -- --url https://your-glimpse-host.example
```

The deployed `/api/readyz` endpoint must return `200` with every check set to
`ok`: env, database, storage, AI, billing, email, quality gate, image model, and
ffmpeg.

When running the verifier on a workstation without ffmpeg, the local ffmpeg
check can still pass if `railway.toml` deploys the Dockerfile and the Dockerfile
installs ffmpeg. The post-deploy `--url` readiness check remains mandatory
because it proves the actual running container can execute ffmpeg.

Motion reels are encoded as fast-start H.264 MP4 files and the protected storage
route must preserve `Range` requests as `206 Partial Content` responses for
mobile Safari and other mobile players. After changing storage delivery or the
gallery video player, run:

```bash
pnpm run test:mobile-reel
```

The `database` readiness check is intentionally stricter than a connection
test. It degrades if launch-critical schema items are missing or nullable,
including owner magic-link/session columns, generated-asset quality metadata
columns, venue media coverage metadata, venue slug and share-token uniqueness,
upload intent uniqueness, owner auth token/session uniqueness, and the partial
unique `stripe_event_id` index that prevents duplicate grants on Stripe retries.

Railway uses `/api/healthz` to check that the process is serving traffic during
setup. Gate customer launch on `/api/readyz` returning 200 and passing the live
checks below. The readiness endpoint checks configuration and database structure.
It cannot establish successful delivery by an external provider.

## Gallery Quality Gate

Before Gemini generation, the server prepares in-memory copies of every couple
and venue reference with deterministic Lanczos resampling. References whose
shortest edge is below 1024px are upscaled to that minimum, while large images
are reduced when possible without dropping below it. Exposure normalization and
mild sharpening are then applied. Stored originals are never modified, and no
generative face restoration is used because invented facial detail would weaken
identity fidelity.

Run the focused preprocessing check after changing this path:

```bash
pnpm run test:reference-upscaler
```

Before changing model, prompt, scene, or reference-selection logic, run the live
gallery QA harness with real consented couple and venue references:

```bash
pnpm run gallery:qa -- --couple ./samples/couple --venue ./samples/venue --out ./qa-output/live-gallery --style cinematic-editorial --couple-name "Avery & Morgan" --consent-confirmed
```

After inspecting `qa-output/live-gallery/review.html`, create
`qa-output/live-gallery/manual-acceptance.json`:

```json
{
  "accepted": true,
  "reviewedBy": "Your Name",
  "reviewedAt": "2026-06-20T00:00:00.000Z",
  "notes": "Both partners are recognizable in all four stills; venue and motion reel approved."
}
```

`pnpm run verify:production` requires this QA evidence by default. Use
`--qa-report` and `--qa-acceptance` for a different QA output folder, or
`--skip-qa` only for local plumbing checks that are not claiming production
readiness.

Production startup refuses:

- image model chains that do not start with Nano Banana 3 or Gemini 3 Pro Image
- image model chains that include unsupported image models, because every
  production frame must preserve all couple references and strong venue context
- disabled gallery quality review
- lowered likeness, per-partner likeness, venue, or composition thresholds
  (targets that retries aim for), or lowered best-effort acceptance floors
  (the minimum a delivered frame may score when no retry reaches the targets;
  frames between floor and target ship for owner review instead of failing
  the session, but integrity checks - two distinct real partners, visible
  faces, no extra people or text - are never waived)
- fewer than 4 frame attempts
- generated image minimum edge below 1024px
- generated image local contrast or sharpness floors below the production
  defaults
- quality reviewers outside Gemini 4 Carbon, Gemini 3.8 Flash and the supported Gemini Pro family
- Gemini `v1` API base URLs (image generation config requires `v1beta`)

Manual review is still required before launch: both partners must be instantly
recognizable as two distinct real identities in all four stills, the venue must
remain the uploaded venue, and the motion reel must be suitable for venue sales
follow-up.

Nano Banana 3 renders by default, with Gemini 3 Pro Image and Nano Banana 2.1 as availability fallbacks. Gemini 4 Carbon checks the results. If Google reports a
temporary resolution-specific quality incident, keep the AI quality gate enabled
and use
`GEMINI_IMAGE_SIZE=1K` only as a temporary operational mitigation after running
the gallery QA harness with real references.

## Direct shop signup

Use one provider for each deployment. Clerk is the default for existing teams.
It requires the live key pair, the registered domain and Organizations enabled.
Keep existing Clerk deployments on that provider to preserve their memberships.

Both private providers create a shop, first location and trial balance in one
transaction. They do not adopt an organization by matching contact details.
Keep the provider stable after launch. Switching providers requires an explicit
identity migration to preserve access to existing shops.

- With `SHOP_AUTH_PROVIDER=password`, the owner supplies a shop name, login email
  and a passphrase of at least 15 characters. The login address is unverified.
  It stays separate from public contact information and billing. The owner must
  save the one-time recovery key. Resetting the password invalidates previous
  sessions and issues a replacement key. Support cannot restore access from
  an email address alone. Rotating the session secret invalidates sessions.
- With `SHOP_AUTH_PROVIDER=email`, the owner confirms a single-use link before
  the account is created. Each verified email owns one business.

### Install private shop accounts

1. Generate the migration with `node scripts/shop-schema.cjs > shop-install.sql`.
   Review it and apply it once in a single database transaction on an authorized
   project. The migration creates the `aislework` schema and the `aislework_api`
   role. The deployment never runs this migration automatically. Keep the schema
   outside the Supabase Data API. Existing public tables and grants are untouched.
   Apply `supabase/shop-credentials.sql` once for password authentication. This
   migration expects an empty private credentials table.
2. Provision the new role with a random SCRAM password and LOGIN via the database
   administrator. Use its session pooler URI on port 5432 as `DATABASE_URL`.
   Set `DATABASE_SCHEMA=aislework` and select the provider above. TLS peer
   verification is required. Set `DATABASE_CA_CERT` to the trusted CA bundle
   when the certificate chain requires a custom root.
3. Set `SESSION_SECRET` to a high-entropy secret of at least 32 characters.
   Set the HTTPS origin. For outbound mail, configure `RESEND_API_KEY` and a
   verified `EMAIL_FROM`.
   Disable email click tracking on authentication links. Each link expires after
   15 minutes. Sessions last seven days and are revoked on sign-out.
4. Register a test account and sign in from a second device. Verify one-time
   recovery and rejection of the old password for password accounts. Confirm
   delivery and one-time link expiry for email accounts. Add a gown with a front
   photo, share a lookbook, generate a synthetic fitting and verify the inquiry
   reaches only the correct shop. Verify Checkout and portal access in a separate
   Stripe test environment before enabling live purchases. A signed duplicate
   webhook must grant credits once.

The isolated test uses local Postgres, a simulated email outbox and signed
synthetic Stripe events. It never contacts the payment or email provider.

## Setup mode

When no provider is configured, the site accepts inquiries at
`/create-venue`. The server stores them under `shop-access/` in the private
Supabase bucket. They require manual follow-up and do not provision accounts,
send email or start a subscription. A working demo is available at `/demo`.
