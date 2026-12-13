import { passwordSignIn } from "@/lib/clerk";
import { ShopPasswordPage } from "./ShopPasswordPage";
import { useState, type FormEvent } from "react";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { sendShopLink, verifyShopLink } from "@workspace/api-client-react";
import { AisleworkLogo } from "@/components/brand/AisleworkLogo";
import "./retail.css";

export function ShopAccountPage({ register = false, token }: { register?: boolean; token?: string }) {
  if (passwordSignIn) return <ShopPasswordPage register={register} />;
  return <ShopLinkPage register={register} token={token} />;
}

function ShopLinkPage({ register, token }: { register: boolean; token?: string }) {
  const [email, setEmail] = useState("");
  const [shopName, setShopName] = useState("");
  const [sent, setSent] = useState(false);
  const [needsEmail, setNeedsEmail] = useState(false);
  const [needsName, setNeedsName] = useState(false);
  const [expired, setExpired] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const name = shopName.trim() || undefined;
      if (token) {
        await verifyShopLink({ token, email: email.trim() || undefined, shopName: name });
        window.location.replace("/catalog");
        return;
      }
      await sendShopLink({ email: email.trim(), shopName: name });
      setSent(true);
    } catch (err) {
      const status = err instanceof Error && "status" in err ? err.status : 0;
      if (token && status === 403) {
        if (needsEmail) setError("Use the address where you received this link.");
        setNeedsEmail(true);
      } else if (token && status === 409) {
        setNeedsName(true);
      } else if (token && (status === 410 || status === 400)) {
        setExpired(true);
      } else {
        setError(
          status === 429
            ? "Too many attempts. Try again in a few minutes."
            : status === 400
              ? "Check your shop name and email."
              : "We couldn’t connect to your shop. Please try again.",
        );
      }
    } finally {
      setPending(false);
    }
  }

  const title =
    needsName || register
      ? "Create your shop."
      : needsEmail
        ? "Confirm your email."
        : token
          ? "Open your shop."
          : "Welcome back.";
  return (
    <main className="shop-access">
      <div className="access-content">
        <AisleworkLogo />
        <div className="access-body shop-onboard">
          <p className="fine-label">For bridal shops</p>
          {sent ? (
            <div role="status">
              <h1>Check your inbox.</h1>
              <p>
                Open the link we sent to <strong>{email}</strong> within 15 minutes to enter your
                catalog.
              </p>
              <button className="shop-switch" onClick={() => setSent(false)}>
                Change email or send again
              </button>
            </div>
          ) : expired ? (
            <div role="alert">
              <h1>Link expired.</h1>
              <p>This link has expired or was already used.</p>
              <a className="aw-btn dark" href="/login">
                Get a new link <ArrowRight size={18} />
              </a>
            </div>
          ) : (
            <>
              <h1 aria-live="polite">{title}</h1>
              <p>
                {needsName
                  ? "Name your shop to start your catalog."
                  : needsEmail
                    ? "Enter the work email that received this link."
                    : token
                      ? "Continue to your gown catalog and fitting requests."
                      : register
                        ? "Verify your work email and add your first gown."
                        : "We’ll send you a secure sign-in link."}
              </p>
              <form onSubmit={submit}>
                {(register || needsName) && (
                  <label>
                    Bridal shop name
                    <input
                      name="shopName"
                      required
                      pattern=".*\S.*"
                      maxLength={120}
                      autoComplete="organization"
                      value={shopName}
                      onChange={(e) => setShopName(e.target.value)}
                    />
                  </label>
                )}
                {(!token || needsEmail) && (
                  <label>
                    Work email
                    <input
                      name="email"
                      type="email"
                      required
                      maxLength={254}
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>
                )}
                <button type="submit" disabled={pending} className="aw-btn dark">
                  {pending
                    ? "One moment…"
                    : token
                      ? "Open catalog"
                      : register
                        ? "Create shop"
                        : "Send sign-in link"}
                  <ArrowRight size={18} />
                </button>
                {error && <p role="alert">{error}</p>}
              </form>
              {!token && (
                <a className="shop-switch" href={register ? "/login" : "/create-venue"}>
                  {register ? "Already have a shop? Sign in" : "New to Aislework? Create a shop"}
                </a>
              )}
            </>
          )}
        </div>
        <a className="access-demo" href="/demo">
          Explore the sample shop <ArrowUpRight size={16} />
        </a>
      </div>
      <img src="/aislework/celine.webp" alt="" />
    </main>
  );
}
