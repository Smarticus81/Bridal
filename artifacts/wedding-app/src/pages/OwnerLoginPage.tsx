import { useState, useEffect } from "react";
import { SignedIn, SignedOut, SignIn } from "@clerk/clerk-react";
import { Redirect } from "wouter";
import { StudioPage } from "@/components/layout/StudioPage";
import { ClerkSetupNotice, ClerkWidgetFrame } from "@/components/auth/OrgGate";
import { ShopAccessPage } from "./ShopAccessPage";
import { ShopAccountPage } from "./ShopAccountPage";
import { ShopGate } from "@/components/auth/OrgGate";
import { shopSignIn, passwordSignIn, clerkConfigured, clerkStatus, studioAppearance } from "@/lib/clerk";

function EmailLogin() {
  const readToken = () => new URLSearchParams(window.location.hash.slice(1)).get("verify");
  const [token, setToken] = useState(readToken);
  useEffect(() => {
    function updateToken() {
      const value = readToken();
      if (value) {
        setToken(value);
        window.history.replaceState(window.history.state, "", window.location.pathname);
      }
    }
    updateToken();
    window.addEventListener("hashchange", updateToken);
    return () => window.removeEventListener("hashchange", updateToken);
  }, []);
  if (token) return <ShopAccountPage key={token} token={token} />;
  return (
    <ShopGate signedOut={<ShopAccountPage />}>
      <Redirect to="/catalog" />
    </ShopGate>
  );
}

export default function OwnerLoginPage() {
  if (passwordSignIn)
    return (
      <ShopGate signedOut={<ShopAccountPage />}>
        <Redirect to="/catalog" />
      </ShopGate>
    );
  if (shopSignIn) return <EmailLogin />;
  if (clerkStatus === "missing") return <ShopAccessPage fromSignIn />;
  if (!clerkConfigured) return <ClerkSetupNotice />;
  return (
    <StudioPage section="Shop access">
      <ClerkWidgetFrame>
        <SignedOut>
          <p className="studio-label">Boutique teams</p>
          <h1>Shop sign-in</h1>
          <SignIn
            appearance={studioAppearance}
            routing="hash"
            signUpUrl="/create-venue"
            forceRedirectUrl="/catalog"
          />
          <a href="/create-venue" className="studio-text-link">
            Set up your shop
          </a>
        </SignedOut>
        <SignedIn>
          <Redirect to="/catalog" />
        </SignedIn>
      </ClerkWidgetFrame>
    </StudioPage>
  );
}
