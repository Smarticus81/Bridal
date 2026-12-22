import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Eye, EyeOff, Copy, Check } from "lucide-react";
import { registerShop, signInShop, recoverShop } from "@workspace/api-client-react";
import { GlimpseLogo } from "@/components/brand/GlimpseLogo";
import "./retail.css";

function RecoveryKey({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  async function copyKey() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <h1>Save your recovery key.</h1>
      <p>
        Keep this key in your password manager. You’ll need it if you forget your password. It’s shown
        only once.
      </p>
      <div className="shop-key">
        <code>{value}</code>
        <button type="button" onClick={copyKey} aria-label={copied ? "Key copied" : "Copy key"}>
          {copied ? <Check size={19} /> : <Copy size={19} />}
        </button>
      </div>
      <div role="status">
        {failed && <p>Select the key above and copy it manually.</p>}
        {copied && <span>Key copied</span>}
      </div>
      <label className="saved-key">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        I’ve saved my key
      </label>
      <button
        type="button"
        className="aw-btn dark"
        disabled={!saved}
        onClick={() => window.location.replace("/catalog")}
      >
        Open catalog <ArrowRight size={18} />
      </button>
    </>
  );
}

export function ShopPasswordPage({ register }: { register: boolean }) {
  const [recover, setRecover] = useState(false);
  const [pending, setPending] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const [key, setKey] = useState("");
  const newPassword = recover || register;
  const title = register ? "Create your shop." : recover ? "Reset password." : "Welcome back.";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email")).trim();
    const password = String(form.get("password"));
    const shopName = String(form.get("shopName") ?? "").trim();
    const recoveryKey = String(form.get("recoveryKey") ?? "").trim();
    setVisible(false);
    setPending(true);
    setError(null);
    try {
      if (register) {
        setKey((await registerShop({ email, password, shopName })).recoveryKey);
      } else if (recover) {
        setKey((await recoverShop({ email, password, recoveryKey })).recoveryKey);
      } else {
        await signInShop({ email, password });
        window.location.replace("/sales");
      }
    } catch (err) {
      const status = err instanceof Error && "status" in err ? err.status : 0;
      if (status === 403) {
        setError(
          <>
            This page couldn’t submit your details.{" "}
            <a className="underline" href={register ? "https://www.glimpsebridal.com/create-venue" : "https://www.glimpsebridal.com/login"}>
              {register ? "Create your shop" : "Sign in"} at www.glimpsebridal.com
            </a>
          </>,
        );
        return;
      }
      setError(
        status === 401
          ? recover
            ? "Check your email and recovery key."
            : "Check your email and password."
          : status === 409
            ? "This account couldn’t be created. Try signing in."
            : status === 429
              ? "Too many attempts. Please try again later."
              : status === 400
                ? "Check your details and use a password of at least 15 characters."
                : "We couldn’t reach your shop. Please try again.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="shop-access">
      <div className="access-content">
        <GlimpseLogo />
        <div className="access-body shop-onboard">
          <p className="fine-label">For bridal shops</p>
          {key ? (
            <RecoveryKey value={key} />
          ) : (
            <>
              <h1>{title}</h1>
              <p>
                {register
                  ? "Start your gown catalog. No card required."
                  : recover
                    ? "Use the key you saved when you created your shop."
                    : "Sign in to your shop workspace."}
              </p>
              <form onSubmit={submit}>
                {register && (
                  <label>
                    Bridal shop name
                    <input
                      name="shopName"
                      required
                      pattern=".*\S.*"
                      maxLength={120}
                      autoComplete="organization"
                    />
                  </label>
                )}
                <label>
                  Work email
                  <input name="email" type="email" required maxLength={254} autoComplete="username" />
                </label>
                {recover && (
                  <label>
                    Recovery key
                    <input
                      type="password"
                      name="recoveryKey"
                      required
                      autoComplete="off"
                      minLength={32}
                      maxLength={32}
                    />
                  </label>
                )}
                <label htmlFor="shop-password">{recover ? "New password" : "Password"}</label>
                <div className="shop-password">
                  <input
                    key={String(newPassword)}
                    id="shop-password"
                    name="password"
                    required
                    type={visible ? "text" : "password"}
                    autoComplete={newPassword ? "new-password" : "current-password"}
                    minLength={newPassword ? 15 : 1}
                    maxLength={256}
                    placeholder={newPassword ? "At least 15 characters" : ""}
                  />
                  <button
                    type="button"
                    aria-label={visible ? "Hide password" : "Show password"}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {!register && (
                  <button
                    type="button"
                    className="shop-recover"
                    disabled={pending}
                    onClick={() => {
                      setRecover(!recover);
                      setError(null);
                      setVisible(false);
                    }}
                  >
                    {recover ? "Back to sign in" : "Forgot password?"}
                  </button>
                )}
                <button type="submit" disabled={pending} className="aw-btn dark">
                  {pending
                    ? "One moment…"
                    : register
                      ? "Create shop"
                      : recover
                        ? "Reset password"
                        : "Sign in"}{" "}
                  <ArrowRight size={18} />
                </button>
                {error && <p role="alert">{error}</p>}
                {register && <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-sm underline">How we protect your shop and customer photos</a>}
              </form>
              <a className="shop-switch" href={register ? "/login" : "/create-venue"}>
                {register ? "Already have a shop? Sign in" : "New to Glimpse? Create a shop"}
              </a>
            </>
          )}
        </div>
        <a className="access-demo" href="/demo">
          Explore the sample shop <ArrowUpRight size={16} />
        </a>
      </div>
      <img src="/glimpse/celine.webp" alt="" />
    </main>
  );
}
