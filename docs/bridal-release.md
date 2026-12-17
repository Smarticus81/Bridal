# Glimpse Bridal release and recovery

The retail application uses the private `aislework` schema. The older venue gallery checks in production-readiness.md apply to `--legacy-gallery` only. The storefront, shop login, QR codes and invitations should all start at https://www.glimpsebridal.com.

## Release checks

Run `pnpm install --frozen-lockfile`, `pnpm run build`, `pnpm test:server`, `pnpm smoke:security` and `pnpm audit --prod` with Node 24 and the repository's pnpm version. Run install, typecheck, test and audit in `mobile` separately. Use a dedicated test environment for sandbox payment and email checks. No production customer records or provider secrets belong in fixtures or artifacts.

Run `pnpm test:recovery` with PostgreSQL 16+ binaries on PATH as a non-root user. It creates an isolated server with only a private Unix socket. This checks forced connection loss, worker interruption before publication, simulated lease expiry, cold database and object restoration, 5,000 leads and 2,500 gowns, and bursts of 3, 10 and 25 fittings across three shops. The renderer uses an 80 ms placeholder. Measure provider latency, failures, cost and quotas separately before increasing capacity. Treat live cost per published look as total model charges including rejected attempts divided by delivered looks for the same interval. Never estimate this from successful attempts alone.

For a release, run `pnpm verify:production -- --url https://www.glimpsebridal.com --qa-report <private-report> --qa-acceptance <private-approval>` inside a trusted release environment. For operations alone use `pnpm verify:production -- --remote-only --url https://www.glimpsebridal.com`. A remote pass covers service checks only. Test links on both hostnames with a throwaway invitation, including its query string. GoDaddy forwarding must retain the full path and query, redirect once over HTTPS, and leave mail and domain-verification records intact.

## Image evidence

`pnpm tryon:qa` exercises the bundled synthetic input. For retail acceptance, store consented adult portraits and authorized matching front-view gown JPEGs outside the checkout. Run `pnpm tryon:review /private/manifest.json` with a configured Gemini key. This sends those images for review and generation, incurs provider charges and writes sensitive local review files in `qa-output/bridal`. Do not use customer uploads. The manifest must confirm `consentForReviewAndProcessing`, `adultsOnly` and `gownRightsConfirmed` as true. Its `cases` array requires relative `subject` and `front` paths, `styleName`, `silhouette`, `fabric`, `neckline` and `color` per fitting. Include multiple people and gowns across skin tones, body types, fabrics and construction details.

Examine every output side by side with its references. Keep unsuccessful trials in the assessment. A stylist who accepts all results records `reviewedBy`, ISO `reviewedAt` and the SHA-256 of the exact report in `reportSha256` in an adjacent `manual-acceptance.json`. Only confirm `accepted`, `identity`, `proportions`, `fabric`, `cut`, `embellishments`, `diverseBodyTypes` and `diverseSkinTones` after review. Match the deployed models and policies. Delete the private evidence when the consented review window ends.

## Monitoring and rollback

Railway gates rollout on `/api/readyz`. The extended operations check includes recent incidents separately so an earlier refund cannot block a healthy fix. The scheduled workflow checks every ten minutes subject to GitHub Actions scheduling. Configure the responsible maintainer's Actions failure notifications and confirm delivery. During an incident use the Railway dashboard and private logs, excluding customer identifiers from reports.

- For workers, inspect oldest due job, leases, warm workers and provider availability. Restarts reclaim expired leases after 90 seconds. Keep total connections below the application role limit of 15. At two replicas with four web connections and two workers each, the upper bound is 12 before rollout overlap. Increase database capacity before adding replicas.
- For refunds, compare fitting jobs with the corresponding charged amount and credit ledger. Check aged or abandoned jobs and recent render failures. Never issue a second refund manually for a settled job. Recheck storage deletion retries independently.
- For delayed or failed signed billing events, inspect only the Bridal webhook on the shared account. Reconcile the event with the shop, invoice and ledger before retrying. Test plans, packs, cancellation, renewal, failure, portal return and redelivery against test credentials. Never connect test events to the live endpoint.
- For email, verify sending-domain status, opted-in delivery and suppression after unsubscribe against a controlled inbox. Leave optional SMS and WhatsApp disabled without approved numbers and templates.
- If a release is bad, redeploy the last compatible successful Railway image. Keep the private migrations. Before rolling back to a pre-room release, suspend new bookings and reconcile overlapping schedules. Never revert to an in-process renderer with queued jobs outstanding. Verify readiness, login, storage and a test fitting. Confirm managed database backup retention and recover a private storage backup in isolated staging before accepting real data. Database backups alone do not include the image bytes.
- The application never connects to the legacy public tables. `supabase/manual/isolate-empty-legacy.sql` is an owner-controlled hardening operation outside automatic migrations. It aborts if those tables contain data or policies. Apply only under approval to change their effective access.

## TestFlight and store release

Use the device checklist in mobile/README.md with one shop device and a second guest device. Exercise guest voting, booking and cancellation, sale, account deletion, guest isolation and sign-out. Verify deletion and retention against the privacy notice. Review the native handoff to Stripe and the business-only purchase rules for the intended storefronts with the Apple account holder. Complete App Privacy, screenshots, review credentials and legal disclosures before a public submission. TestFlight distribution is separate.

## Billing before accepting paid shops

The operational readiness probe checks each configured Stripe price and the active customer portal. It caches success for five minutes and failures for 30 seconds. Routing health stays independent of provider availability. A failed price check stops Checkout for that offer. Keep the portal available for existing customers to cancel or update their card.

- Use the $149 and $399 monthly USD prices and the $49 **one-time** USD price. The shared merchant also has a recurring $49 price. Leave unrelated prices untouched.
- The portal must allow payment method updates, cancellation and changes between only the two monthly prices, with no proration or quantity changes. A plan change affects the allowance on the next paid cycle.
- Keep test and live accounts, webhook signing secrets and databases separate. A restricted key needs customer, Checkout and portal session write access, including listing and expiring Checkout sessions. Direct read permissions for prices, portal configurations and subscriptions enable deeper monitoring.
- If Stripe denies catalog reads with HTTP 403, the server requires an exact match to the reviewed live price and portal IDs and a successful authenticated Checkout read. This check cannot detect later edits to a portal configuration. Recheck the portal in Stripe after changes. A new price or portal needs fresh review before updating the IDs in stripeOffers.ts. Missing credentials, unknown prices and provider outages fail closed.
- Every new or resumed Checkout must match the expected customer, mode, amount and currency before the app shares its link. If Stripe denies subscription reads, the app also checks completed subscription sessions against signed cancellation entries. It refuses to create another subscription when that history is incomplete.
- Subscribe the Bridal endpoint to checkout.session.completed, checkout.session.async_payment_succeeded, invoice.paid and customer.subscription.deleted. Keep its pinned API version. An active second subscription for one shop triggers a retry and an operational alert. Review that shop in Stripe before resolving any duplicate charge.
- For sandbox acceptance, open each offer from an isolated shop, cancel and resume Checkout, switch tiers, try a declined card and finish a successful payment. Compare the signed event, single ledger entry and shop balance. Exercise renewal, portal cancellation, a replay and a second shop. Never send test events to live.
