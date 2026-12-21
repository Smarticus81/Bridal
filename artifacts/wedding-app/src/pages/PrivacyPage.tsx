import { GlimpseLogo } from "@/components/brand/GlimpseLogo";

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-8 px-6 py-10 text-[16px] leading-relaxed">
      <a href="/" aria-label="Glimpse Bridal home">
        <GlimpseLogo variant="seal" />
      </a>
      <header>
        <p className="text-sm">Glimpse Bridal · December 2026</p>
        <h1 className="my-4 font-display text-5xl">Your fitting, your choice</h1>
        <p>
          Virtual fittings help you compare gowns before a boutique visit. Digitally generated previews can change details,
          proportions and color. Confirm fabric, sizing and fit with your stylist.
        </p>
      </header>
      <section>
        <h2 className="mb-2 text-2xl">Before you upload</h2>
        <p>
          Use a photo of yourself as an adult. Only upload images you have permission to use. Glimpse sends
          your photo and gown references to Google Gemini for review, generation and quality checks. Your
          email identifies your fittings. An image fingerprint records which photo you authorized. We use
          private storage for fitting photos and previews.
        </p>
      </section>
      <section>
        <h2 className="mb-2 text-2xl">Who can see it</h2>
        <p>
          Your browser stores access to your dressing room. Anyone with a shared preview or voting link can
          see what you shared. A voting link can be revoked. Individual preview links last until deletion or
          expiry. Avoid forwarding private links or leaving a shared device signed in.
        </p>
        <p className="mt-3">
          Requesting a fitting gives your boutique your contact and gown details. Sharing your shortlist and
          receiving reminders are optional. Unsubscribe from the link in the reminder email. Your stylist’s
          activity report excludes your photo.
        </p>
      </section>
      <section>
        <h2 className="mb-2 text-2xl">Remove a fitting</h2>
        <p>
          While a fitting is processing, choose <b>Cancel fitting and delete photo</b>. For a finished
          preview, open your original dressing room and choose <b>Delete my try-on and photo</b>. Each new
          try-on stores a separate photo. Delete each unwanted look before leaving a shared device. Leaving
          the room removes local access. It does not erase server copies.
        </p>
        <p className="mt-3">
          The default photo retention period is 90 days. Cleanup runs hourly and retries failed file removals.
          Consent history, appointment, contact, sales and credit records have a separate purpose and may
          remain after photo deletion. For assistance with those records or lost access, contact the boutique
          that sent your invitation.
        </p>
      </section>
      <section>
        <h2 className="mb-2 text-2xl">Shop accounts</h2>
        <p>
          We store shop details, credentials in hashed form, inventory, appointments, sales records and usage.
          Stripe processes payments. Resend delivers transactional email. Supabase stores data and Railway
          hosts the service. Shop owners are responsible for obtaining permission before uploading catalog
          material or contacting customers.
        </p>
        <p className="mt-3">
          To close your shop, cancel any active plan in Stripe and wait for the paid period to end. Go to{" "}
          <a className="underline" href="/dashboard#account">
            Account and privacy
          </a>{" "}
          and confirm with your password. Closing removes all locations and schedules private files for
          deletion. Financial records may be retained.
        </p>
      </section>
      <a className="inline-block underline" href="/bride-guide">
        Open the fitting guide
      </a>
    </main>
  );
}
