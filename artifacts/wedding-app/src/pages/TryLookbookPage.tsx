import { LiveFitting, SamplePhoto } from "../retail/LiveFitting";
import { Closet, useCloset, type ClosetState } from "../retail/Closet";
import { score, empty, money, type Look } from "../retail/data";
import { StudioMasthead } from "@/components/layout/StudioPage";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import {
  useGetLookbookByToken,
  useStartTryonJob,
  useCreateLead,
  useGetSessionByToken,
  getGetSessionByTokenQueryKey,
  useForgetTryonLook,
  getGetLookbookByTokenQueryKey,
  type TryDress,
  type TryonLookResponse,
} from "@workspace/api-client-react";
import { useUpload } from "@workspace/object-storage-web";

/**
 * The bride's remote entry: /try/:lookbookToken. No account, ever. A dark
 * surface (§8 — dark where you look at images) with the shop's curated dresses.
 * Tapping a dress opens the try-on: her photo, her email, her consent, then the
 * garment-fidelity–gated look, revealed with a drape animation. The
 * visualization disclaimer appears on every look surface (invariant 5).
 */

// Kept as a literal so the exact required string ships in the bundle and is
// assertable by smoke:security.
const VISUALIZATION_DISCLAIMER = "Visualization only — not a representation of fit, size, or exact fabric.";

const UNUSABLE_MESSAGE: Record<string, string> = {
  expired: "This lookbook has expired. Ask your shop for a fresh link.",
  revoked: "This lookbook is no longer available.",
};

function storageImageUrl(objectKey: string, shareToken?: string): string {
  const token = shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : "";
  return `/api/storage${objectKey}${token}`;
}

function dressLine(dress: TryDress): string {
  return [dress.designer, dress.silhouette, dress.neckline].filter(Boolean).join(" · ");
}

export default function TryLookbookPage({ present = false }: { present?: boolean }) {
  const { lookbookToken } = useParams<{ lookbookToken: string }>();
  return <BrideLookbook key={lookbookToken} token={lookbookToken || ""} live={present} />;
}

type PhotoDraft = { file: File | null; email: string; sample?: boolean };

function BrideLookbook({ token, live }: { token: string; live: boolean }) {
  // Presentation is a view of a regular private fitting, never a billing or access flag.
  const [draft, setDraft] = useState<PhotoDraft>({ file: null, email: "" });

  const query = useGetLookbookByToken(token, {
    query: {
      queryKey: getGetLookbookByTokenQueryKey(token),
      enabled: !!token,
    },
  });

  const closet = useCloset(token, !!query.data?.usable);
  const prefs = { ...empty, ...closet.query.data?.preferences };
  // The room is scoped to this browser and excludes purged and revoked looks.
  // A favorite can sort ahead of the newest fitting, so use the session ID.
  const lastJob = closet.query.data?.looks.reduce<Look | undefined>(
    (latest, look) => look.token && (!latest || look.id > latest.id) ? look : latest,
    undefined,
  )?.token;
  useEffect(() => {
    // Retire the previous tab-local shortcut, which could outlive a deletion.
    try {
      sessionStorage.removeItem("bridal:job:" + token);
    } catch {
      /* Private browsing */
    }
  }, [token]);
  const [activeDress, setActiveDress] = useState<TryDress | null>(null);

  return (
    <main className="fitting-house min-h-screen bg-background text-foreground">
      <StudioMasthead section={live ? "Live fitting" : "Private fitting"} />
      <div className="mx-auto max-w-4xl px-5 py-7">
        {query.isLoading && <p className="text-muted-foreground">Loading your lookbook…</p>}

        {query.isError && (
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold">This link isn't valid.</h1>
            <p className="text-muted-foreground">
              Double-check the link your shop sent, or ask them for a new one.
            </p>
          </div>
        )}

        {query.data && (
          <>
            <header className="invitation-heading">
              <div>
                <p className="text-sm uppercase tracking-widest text-muted-foreground">
                  {query.data.shopName}
                </p>
                <h1 className="mt-3 font-display text-5xl leading-tight">{live && query.data.usable ? "Choose a gown." : "Your private fitting."}</h1>
                {query.data.usable ? (
                  <p className="mt-2 text-muted-foreground">{live ? "Try it on with a sample photo or your own." : "Choose a gown to see it on you."}</p>
                ) : (
                  <p className="mt-2 text-amber-100">
                    {UNUSABLE_MESSAGE[query.data.reason ?? ""] ?? "This lookbook is no longer available."}
                  </p>
                )}
              </div>
              <div className="invitation-count">
                <strong>{query.data.dresses.length}</strong>
                <span>{query.data.dresses.length === 1 ? "selected gown" : "selected gowns"}</span>
              </div>
            </header>

            {!live && <p className="bride-help">
              <a href="/bride-guide" target="_blank" rel="noreferrer">
                Watch the guides ↗
              </a>{" "}
              <span>Photo tips and fitting requests.</span>
            </p>}
            {query.data.usable && lastJob && (
              <a
                className="mb-8 inline-block rounded-none border border-neutral-600 px-5 py-3 text-sm"
                href={`/look/${encodeURIComponent(lastJob)}`}
              >
                Open your latest fitting →
              </a>
            )}
            {query.data.usable && (!live || !!closet.query.data?.looks.length) && (
              <Closet closet={closet} token={token} onDeleted={() => setDraft({ file: null, email: "" })} />
            )}
            <section className={live && query.data.dresses.length === 2
              ? "invitation-rail mx-auto grid max-w-xl grid-cols-2 gap-4 md:gap-6"
              : "invitation-rail grid grid-cols-2 gap-4 md:gap-6 lg:grid-cols-3"}>
              {[...query.data.dresses]
                .sort((a, b) => score(b, prefs) - score(a, prefs))
                .map((dress) => (
                  <article key={dress.id} className="group">
                    <button
                      type="button"
                      disabled={!query.data.usable || !dress.frontImageObjectKey || !closet.query.data}
                      onClick={() => setActiveDress(dress)}
                      className="block w-full overflow-hidden rounded-sm bg-card text-left ring-1 ring-border transition hover:ring-neutral-600 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <div className="aspect-[2/3] w-full overflow-hidden bg-[#f1eae2]">
                        {dress.frontImageObjectKey ? (
                          <img
                            src={storageImageUrl(dress.frontImageObjectKey)}
                            alt={dress.styleName}
                            className="h-full w-full object-contain transition duration-500 group-hover:scale-[1.02]"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                            <span className="font-serif text-lg">{dress.styleName}</span>
                          </div>
                        )}
                      </div>
                      <div className="p-3">
                        <h2 className="font-serif text-xl">{dress.styleName}</h2>
                        <p className="mt-1 font-mono text-xs uppercase tracking-wider text-muted-foreground">
                          {dressLine(dress) || " "}
                        </p>
                        {query.data.usable && (
                          <p className="mt-3 text-sm text-muted-foreground transition group-hover:underline">
                            See it on you →
                          </p>
                        )}
                      </div>
                    </button>
                  </article>
                ))}
              {query.data.dresses.length === 0 && (
                <p className="text-muted-foreground">Your shop hasn't added dresses to this lookbook yet.</p>
              )}
            </section>

            <footer className="mt-16 border-t border-neutral-800 pt-6">
              <p className="text-xs text-muted-foreground">{VISUALIZATION_DISCLAIMER}</p>
            </footer>
          </>
        )}
      </div>

      <AnimatePresence>
        {activeDress && query.data && (
          <TryOnPanel
            key={activeDress.id}
            closet={closet}
            live={live}
            draft={draft}
            setDraft={setDraft}
            token={token}
            dress={activeDress}
            shopSlug={query.data.shopSlug}
            uploadToken={query.data.uploadToken}
            onClose={() => {
              setActiveDress(null);
              void closet.query.refetch();
            }}
          />
        )}
      </AnimatePresence>
    </main>
  );
}

type TryOnStep = "form" | "generating" | "done" | "error";

function TryOnPanel({
  live,
  closet,
  draft,
  setDraft,
  token,
  dress,
  shopSlug,
  uploadToken,
  onClose,
}: {
  live: boolean;
  closet: ClosetState;
  draft: PhotoDraft;
  setDraft: React.Dispatch<React.SetStateAction<PhotoDraft>>;
  token: string;
  dress: TryDress;
  shopSlug: string;
  uploadToken: string;
  onClose: () => void;
}) {
  const [presenting, setPresenting] = useState(live);
  const [step, setStep] = useState<TryOnStep>("form");
  const { file, email } = draft;
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<TryonLookResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  const { uploadFile, isUploading } = useUpload({
    purpose: "couple",
    venueSlug: shopSlug,
    uploadToken,
  });
  const startJob = useStartTryonJob();
  const [jobToken, setJobToken] = useState("");
  const queryClient = useQueryClient();
  const lead = useCreateLead();
  const busy = useRef(false);
  const job = useGetSessionByToken(jobToken, {
    query: {
      queryKey: getGetSessionByTokenQueryKey(jobToken),
      enabled: Boolean(jobToken),
      refetchInterval: (q) => (["ready", "failed"].includes(q.state.data?.status ?? "") ? false : 3000),
    },
  });
  useEffect(() => {
    const data = job.data;
    if (!data) return;
    if (data.status === "failed") {
      setErrorMessage(data.errorMessage || "Your look could not be delivered.");
      setStep("error");
    }
    if (data.status === "ready" && data.generatedAssets[0]) {
      setResult({
        shareToken: jobToken,
        objectKey: data.generatedAssets[0].objectKey,
        disclaimer: VISUALIZATION_DISCLAIMER,
        consultantReview: false,
      });
      void closet.query.refetch();
      setStep("done");
    }
  }, [job.data, jobToken]);
  const forget = useForgetTryonLook({
    request: { headers: { "X-Glimpse-Room": closet.owner } },
  });
  const [forgotten, setForgotten] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  const shareWithPeople = async () => {
    if (!result) return;
    const url = `${window.location.origin}/look/${result.shareToken}`;
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
    } catch {
      // Clipboard blocked — fall back to a prompt so the link is still reachable.
      window.prompt("Copy your share link:", url);
    }
  };

  const forgetLook = async () => {
    if (!jobToken || lead.isPending) return;
    try {
      await forget.mutateAsync({ shareToken: jobToken });
      closet.dropLook(jobToken);
      setJobToken("");
      setResult(null);
      setDraft({ file: null, email: "" });
      setForgotten(true);
      setStep("done");
      void closet.query.refetch();
    } catch {
      // Non-fatal: leave the look on screen; the bride can retry the deletion.
    }
  };

  const formReady = !!file && !!email.trim() && consent;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file || !email.trim() || !consent || busy.current) return;
    busy.current = true;
    setJobToken("");
    lead.reset();
    forget.reset();
    setPresenting(live);
    setStep("generating");
    setErrorMessage("");
    try {
      const uploaded = await uploadFile(file);
      if (!uploaded) throw new Error("We couldn't read that photo. Try a clear, full-length one.");
      const accepted = await startJob.mutateAsync({
        lookbookToken: token,
        data: {
          roomKey: closet.owner,
          dressId: dress.id,
          bridePhotoObjectKey: uploaded.objectPath,
          brideEmail: email.trim(),
          consent: true,
        },
      });
      void closet.query.refetch();
      setJobToken(accepted.shareToken);
      void queryClient.invalidateQueries({
        queryKey: getGetLookbookByTokenQueryKey(token),
      });
    } catch (err) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        (err instanceof Error ? err.message : "We couldn't create this look. Please try again.");
      setErrorMessage(message);
      setStep("error");
    } finally {
      busy.current = false;
    }
  };

  if (presenting && file && jobToken && dress.frontImageObjectKey && !forgotten &&
      (step === "generating" || (step === "done" && result))) {
    return (
      <div className="fixed inset-0 z-50">
        <LiveFitting
          file={file}
          front={storageImageUrl(dress.frontImageObjectKey)}
          gown={dress.styleName}
          preview={result ? storageImageUrl(result.objectKey, result.shareToken) : undefined}
          disclaimer={VISUALIZATION_DISCLAIMER}
          onExit={() => setPresenting(false)}
          onNext={onClose}
        />
      </div>
    );
  }
  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={() => {
        if (step !== "generating" || jobToken) onClose();
      }}
    >
      <motion.div
        className="max-h-[94dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-6 ring-1 ring-border sm:rounded-sm"
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 40, opacity: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 28 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between">
          <div>
            <h2 className="font-serif text-2xl">{dress.styleName}</h2>
            <p className="mt-1 font-mono text-xs uppercase tracking-wider text-muted-foreground">
              {dressLine(dress)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={step === "generating" && !jobToken}
            className="rounded-none p-1 text-muted-foreground hover:text-foreground"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {step === "generating" && (
          <section className="py-8 text-center" role="status" aria-live="polite">
            <div className="relative mx-auto mb-6 grid h-24 w-24 place-items-center" aria-hidden="true">
              <div className="absolute inset-1 rounded-full border border-amber-700/25 border-t-amber-700 motion-safe:animate-spin [animation-duration:4s]" />
              <div className="absolute inset-4 rounded-full border border-amber-700/20 border-b-amber-700 motion-safe:animate-spin [animation-direction:reverse] [animation-duration:3s]" />
              <span className="font-display text-3xl">G</span>
            </div>
            <h3 className="font-display text-3xl">
              {jobToken
                ? "Your fitting is underway"
                : isUploading
                  ? "Uploading your photo"
                  : "Checking your photo"}
            </h3>
            <p className="mx-auto mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">
              {jobToken
                ? "This can take a few minutes. Keep exploring gowns and return here for your preview."
                : "Keep this window open until your photo is saved."}
            </p>
            {jobToken && (
              <div className="mt-7 grid justify-items-center gap-4">
                <button
                  className="w-full bg-primary px-5 py-3 text-primary-foreground"
                  type="button"
                  onClick={onClose}
                >
                  Keep browsing
                </button>
                <a className="text-sm underline underline-offset-4" href={`/look/${jobToken}`}>
                  View fitting status
                </a>
                <button
                  className="text-xs text-muted-foreground underline underline-offset-4"
                  type="button"
                  disabled={forget.isPending}
                  onClick={() => {
                    if (confirm("Stop this fitting and delete the uploaded photo?")) void forgetLook();
                  }}
                >
                  {forget.isPending ? "Removing photo…" : "Cancel fitting and delete photo"}
                </button>
                {forget.isError && <p role="alert">We couldn’t confirm deletion. Please try again.</p>}
              </div>
            )}
          </section>
        )}
        {step === "form" && (
          <form onSubmit={submit} className="space-y-5">
            {live && (
              <SamplePhoto
                selected={!!draft.sample}
                onUse={(chosen) => {
                  setDraft((prev) => ({ ...prev, file: chosen, sample: true }));
                  setConsent(false);
                }}
              />
            )}
            <div>
              <label htmlFor="bride-photo" className="mb-2 block text-sm text-muted-foreground">
                Your full-length photo
              </label>
              <label className="flex flex-wrap items-center gap-2 text-sm cursor-pointer has-[:focus-visible]:ring-2">
                <span className="bg-primary px-3 py-2 text-primary-foreground">
                  {file ? "Change photo" : "Choose photo"}
                </span>
                <span>{file ? file.name : "JPG, PNG, or WebP"}</span>
                <input
                  id="bride-photo"
                  type="file"
                  className="sr-only"
                  aria-label="Your full-length photo"
                  accept="image/jpeg,image/png,image/webp"

                  onChange={(e) => {
                    const photo = e.target.files?.[0];
                    if (photo) {
                      setDraft((prev) => ({ ...prev, file: photo, sample: false }));
                      if (live) setConsent(false);
                      e.target.value = "";
                    }
                  }}
                />
              </label>
              <p className="mt-2 text-xs text-muted-foreground">
                Stand alone in even light, facing the camera with your arms clear of your waist. Include your
                head and feet.
              </p>
            </div>

            <div>
              <label htmlFor="bride-email" className="mb-2 block text-sm text-muted-foreground">
                Your email
              </label>
              <input
                id="bride-email"
                type="email"
                required
                value={email}

                onChange={(e) => {
                  const value = e.target.value;
                  setDraft((prev) => ({ ...prev, email: value }));
                }}
                placeholder="you@example.com"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-neutral-400 focus:outline-none"
              />
            </div>

            <label className="flex items-start gap-3 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={consent}

                onChange={(e) => setConsent(e.target.checked)}
                className="mt-1"
              />
              <span>{draft.sample
                ? "I’m 18 or older and agree to create a new preview with Maya’s sample photo and this gown."
                : "I’m 18 or older and agree to Glimpse digitally combining my photo with the gown photo to create this preview."}</span>
            </label>

            <p className="text-xs leading-relaxed text-muted-foreground">
              Your photo and preview expire after 90 days. Delete them sooner in your dressing room.{" "}
              <a className="underline" href="/privacy" target="_blank" rel="noopener noreferrer">
                Photo privacy
              </a>
            </p>
            <button
              type="submit"
              disabled={!formReady}
              className="w-full rounded-none bg-primary py-3 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {live ? `Generate ${dress.styleName} live` : "See it on you"}
            </button>
            <p className="text-center text-xs text-muted-foreground">{VISUALIZATION_DISCLAIMER}</p>
          </form>
        )}

        {forgotten && (
          <div className="space-y-4 py-6 text-center">
            <p className="text-lg">Your try-on has been deleted.</p>
            <p className="text-sm text-muted-foreground">
              Your uploaded photo and any preview have been removed.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-none border border-input py-3 text-sm text-foreground hover:border-neutral-500"
            >
              Try another dress
            </button>
          </div>
        )}

        {step === "done" && result && !forgotten && (
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-sm bg-background">
              <img
                src={storageImageUrl(result.objectKey, result.shareToken)}
                alt={`${dress.styleName} on you`}
                className="w-full max-h-[45svh] object-contain"
              />
              {/* Drape reveal — a soft curtain lifting off the finished look. */}
              <motion.div
                className="pointer-events-none absolute inset-0 bg-card"
                initial={{ y: 0 }}
                animate={{ y: "-100%" }}
                transition={{
                  duration: 1.1,
                  ease: [0.16, 1, 0.3, 1],
                  delay: 0.15,
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">{result.disclaimer}</p>
          </div>
        )}

        {step === "error" && !forgotten && (
          <div className="space-y-4">
            <p role="alert" className="border-l-2 border-primary pl-3 text-sm">
              {errorMessage}
            </p>
            <button
              type="button"
              disabled={lead.isPending || forget.isPending}
              onClick={() => {
                if (jobToken) setDraft((previous) => ({ ...previous, file: null, sample: false }));
                setJobToken("");
                setStep("form");
              }}
              className="w-full border border-input py-3 text-sm font-medium hover:border-current"
            >
              {jobToken ? "Try another photo" : "Try again"}
            </button>
          </div>
        )}

        {!forgotten && jobToken && (step === "done" || step === "error") && (
          <div className="mt-4 space-y-2 border-t border-input pt-4">
            {result && (
              <button
                type="button"
                className="gr-room-action"
                onClick={() => {
                  onClose();
                  setTimeout(
                    () => document.querySelector(".gr-room")?.scrollIntoView({ behavior: "smooth" }),
                    150,
                  );
                }}
              >
                {closet.query.data?.slots.length
                  ? "Book a time or compare looks"
                  : "Open dressing room & favorites"}
              </button>
            )}
            <div className="text-center">
              <p role="status" className="text-sm text-muted-foreground">
                {lead.isSuccess ? (
                  "Your stylist has your email and gown choice."
                ) : (
                  <>Ask your stylist to email you about trying {dress.styleName} in store.</>
                )}
              </p>
              <button
                type="button"
                disabled={lead.isPending || lead.isSuccess || forget.isPending}
                onClick={() =>
                  lead.mutate({
                    data: {
                      lookbookToken: token,
                      email: email.trim(),
                      shareToken: jobToken,
                    },
                  })
                }
                className="mt-2 w-full rounded-sm bg-primary py-3 text-sm font-medium text-primary-foreground disabled:opacity-80"
              >
                {lead.isSuccess ? "Fitting request sent" : lead.isPending ? "Sending…" : "Request a fitting"}
              </button>
              {lead.isError && (
                <p role="alert" className="text-sm">
                  Your request could not be sent. Please try again.
                </p>
              )}
            </div>
            {result && (
              <>
                <button
                  type="button"
                  onClick={shareWithPeople}
                  className="w-full border border-input py-2 text-sm font-medium"
                >
                  {shareCopied ? "Link copied" : "Share with your people"}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full rounded-none border border-input py-3 text-sm text-foreground hover:border-neutral-500"
                >
                  Try another dress
                </button>
              </>
            )}
            <button
              type="button"
              onClick={forgetLook}
              disabled={forget.isPending || lead.isPending}
              className="w-full py-2 text-center text-xs text-muted-foreground underline hover:text-muted-foreground disabled:opacity-50"
            >
              {forget.isPending ? "Deleting…" : result ? "Delete my try-on and photo" : "Delete my photo"}
            </button>
            {forget.isError && (
              <p role="alert" className="text-sm">
                Your photo could not be deleted. Please try again.
              </p>
            )}
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
