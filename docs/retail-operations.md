# Glimpse for bridal shops

## Launch a location

1. Create a shop at `/create-venue` and save the recovery key privately. Staff sign in at `/login`.
2. Open **Gown catalog**. Add a style or import the CSV template. Check the preview and match front photos by SKU. Verify the boutique has permission to use the images. Check prices, availability, silhouette, neckline and fabric. AI suggestions need a stylist’s review before saving.
3. In **Lookbooks**, make either a personal invitation or an open catalog. Send the personal link only to its intended recipient. The same public collection can serve many independent dressing rooms. Keep track of collection expiration dates.
4. In **Storefront**, select a location and an active open catalog. Add the address and save. Place the website link or button on your site, share the social link and print the QR sign. Replacing the linked collection keeps the printed code usable. Revoke a lookbook to close its original link.
5. In **Calendar**, publish available fitting times for each location. Times appear in the device’s time zone. A location can offer one appointment at a time. Conflict checks protect overlapping times and simultaneous bookings. If a cancellation is initiated by staff, contact the bride separately.
6. In **Sales overview**, review the day’s schedule and opt-in shortlists. Find the exact gown and SKU in **Fitting requests**. Record contact, appointments and visits. For a completed sale, select the gown actually purchased and enter the amount in USD. Save once per purchase. Correcting that entry updates the original sale. Changing it to another stage removes the amount from totals. Collect payment through the store’s normal checkout.
7. Review requests, conversion and sales by gown. A lead represents a request or booking. A customer can make more than one request. Traffic counts represent browser rooms per collection. The source is recorded on first entry. Revenue is based on manually recorded sales and does not reconcile taxes, refunds, payments or inventory from an external POS.

## The shopper’s experience

A shopper opens a collection on her device and can complete **Find my style**. Her choices reorder available styles. She selects a gown, supplies a clear full-length photo and email, provides consent and starts a preview. The AI visualization helps compare styles. Use an in-person visit to assess color, measurements and fit.

She can return to the same collection in the same browser while the invitation and photos are active. A secret stored on the device opens the room. She can heart and rank looks, compare two, and share selected favorites using a voting link. Anyone with that link can view the shared looks. Updating or stopping the poll invalidates its previous link. Votes represent browser choices. Separate single-look links remain usable until the preview is deleted or expires.

She can request a fitting, or pick an available time and a gown, download the calendar event and cancel a future slot. A downloaded calendar event is a snapshot. She updates her calendar manually if a reservation changes. Leave a shared device only after deleting unwanted previews and selecting **Leave this room**. Clearing the browser’s storage removes access.

## Privacy, messaging and usage

- Activity sharing and reminders are separate opt-ins. The stylist receives the agreed details and favorites, without the shopper’s photos. A fitting request shares contact and gown details with the shop. Purging a photo also clears its favorites and poll votes. Business records such as appointments and sales have a separate lifecycle.
- An optional reminder needs the shopper’s email confirmation after a successful look. The store chooses a delay of 1 to 168 hours. A fitting request, expired link or withdrawal prevents future reminders. The worker checks every minute. Delivery counts indicate provider acceptance. After five unsuccessful attempts, verify sender configuration and inspect the failed count.
- Email, text and WhatsApp composition links use the stylist’s device. Direct invitations require an active subscription, a configured sender and permission from the recipient. For SMS supply `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM`. WhatsApp also uses the account credentials with `TWILIO_WHATSAPP_FROM` and an approved `TWILIO_WHATSAPP_TEMPLATE`. Variables 1, 2 and 3 correspond to the boutique, lookbook URL and guide URL. Use E.164 numbers and configure sender registration and opt-out handling with the provider before enabling live messaging.
- The credit balance belongs to the shop. There is no per-bride quota. Paid shops can enable continued previews below zero. Future credit grants cover that balance first. No additional charge is created automatically. Trials and inactive subscriptions need available credits.

## Deployment and verification

Apply `supabase/retail.sql` once to an existing private shop installation before deploying the application. New private schema installations include it through `scripts/shop-schema.cjs`. The eight new tables require the private shop server role and row-level security. Do not expose the private schema through a public API. To roll back the app, retain the tables and restore the prior service version.

Run `pnpm run build`, `pnpm run smoke:security`, `python3 scripts/narration/verify.py` and the server tests. Verify `/api/readyz` and the live shop login. Use a synthetic shop and user for the fitting test. Confirm room isolation, cancellation, vote revocation, access after deletion and sale attribution. Never put links with private tokens, photos or credentials into logs.
