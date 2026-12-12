import { useRequestShopAccess } from "@workspace/api-client-react";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { AisleworkLogo } from "@/components/brand/AisleworkLogo";
import "./retail.css";

export function ShopAccessPage({ fromSignIn = false }: { fromSignIn?: boolean }) {
  const request = useRequestShopAccess();
  const choice = new URLSearchParams(window.location.search).get("plan");
  const plan = choice === "starter" || choice === "growth" ? choice : undefined;

  return (
    <main className="shop-access">
      <div className="access-content">
        <AisleworkLogo />
        <div className="access-body">
          <p className="fine-label">{plan ? plan + " plan" : "For bridal shops"}</p>
          {request.isSuccess ? (
            <div role="status">
              <h1>Request received.</h1>
              <p>We’ll follow up at {request.variables.data.email} about access for your shop.</p>
              <a className="aw-btn dark" href="/demo">
                Try the shop demo <ArrowRight size={18} />
              </a>
            </div>
          ) : (
            <>
              <h1>Request shop access.</h1>
              <p>
                {fromSignIn ? "Shop sign-in is currently unavailable. " : ""}Leave your details so we can
                follow up by email.
              </p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (request.isPending) return;
                  const values = new FormData(event.currentTarget);
                  request.mutate({
                    data: {
                      shopName: String(values.get("shopName")).trim(),
                      email: String(values.get("email")).trim(),
                      plan,
                    },
                  });
                }}
              >
                <label>
                  Bridal shop name
                  <input
                    required
                    pattern=".*\S.*"
                    name="shopName"
                    autoComplete="organization"
                    maxLength={120}
                  />
                </label>
                <label>
                  Work email
                  <input required type="email" name="email" autoComplete="email" maxLength={254} />
                </label>
                <button type="submit" disabled={request.isPending} className="aw-btn dark">
                  {request.isPending ? "Sending…" : "Request access"} <ArrowRight size={18} />
                </button>
                {request.isError && (
                  <p role="alert">
                    {request.error.status === 400
                      ? "Check the shop name and email address."
                      : request.error.status === 429
                        ? "Too many attempts. Please try again later."
                        : "We couldn’t save your request. Please try again."}
                  </p>
                )}
              </form>
            </>
          )}
        </div>
        <a className="access-demo" href={request.isSuccess ? "/" : "/demo"}>
          {request.isSuccess ? "Back to Aislework" : "Explore the sample shop"} <ArrowUpRight size={16} />
        </a>
      </div>
      <img src="/aislework/celine.webp" alt="" />
    </main>
  );
}
