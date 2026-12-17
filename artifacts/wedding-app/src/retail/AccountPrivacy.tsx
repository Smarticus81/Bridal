import { useState } from "react";
import { deleteShopAccount } from "@workspace/api-client-react";
import { passwordSignIn } from "@/lib/clerk";

export function AccountPrivacy({ subscribed }: { subscribed: boolean }) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <section id="account" className="gr space-y-4 border-t pt-7">
      <h2>Account and privacy</h2>
      <a className="gr-link" href="/privacy">
        Photo consent, storage and privacy
      </a>
      {passwordSignIn && (
        <details className="gr-details">
          <summary>Close this shop</summary>
          {subscribed ? (
            <p>
              Cancel your plan in{" "}
              <a className="underline" href="#billing">
                Manage billing
              </a>
              . You can close the shop once your paid period ends.
            </p>
          ) : (
            <form
              className="my-4 max-w-lg space-y-4"
              onSubmit={async (event) => {
                event.preventDefault();
                if (busy) return;
                const form = new FormData(event.currentTarget);
                if (form.get("confirm") !== "DELETE") return;
                setBusy(true);
                setErr("");
                try {
                  await deleteShopAccount({
                    password: String(form.get("password")),
                    confirmation: "DELETE",
                  });
                  window.location.replace("/");
                } catch (error) {
                  const status = error instanceof Error && "status" in error ? error.status : 0;
                  setErr(
                    status === 403
                      ? "Check your password."
                      : status === 409
                        ? "Please finish canceling your subscription first."
                        : status === 429
                          ? "Please wait 15 minutes and try again."
                          : "We couldn’t close the shop. Please sign in again.",
                  );
                  setBusy(false);
                }
              }}
            >
              <p>
                This permanently removes your account, locations, catalog, invitations and customer records.
                Remaining credits will be lost. Private photos are scheduled for deletion.
              </p>
              <label className="block">
                Your password
                <input
                  required
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  className="block w-full border p-3"
                />
              </label>
              <label className="block">
                Type DELETE to confirm
                <input
                  required
                  name="confirm"
                  autoComplete="off"
                  pattern="DELETE"
                  className="block w-full border p-3"
                />
              </label>
              {err && <p role="alert">{err}</p>}
              <button className="gr-button" disabled={busy}>
                {busy ? "Closing…" : "Permanently close shop"}
              </button>
            </form>
          )}
        </details>
      )}
    </section>
  );
}
