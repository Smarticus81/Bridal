import { SignedIn, SignedOut, SignIn } from "@clerk/clerk-react";
import { Redirect } from "wouter";
import { StudioPage } from "@/components/layout/StudioPage";
import { ClerkSetupNotice, ClerkWidgetFrame } from "@/components/auth/OrgGate";
import { ShopAccessPage } from "./ShopAccessPage";
import { clerkConfigured, clerkStatus, studioAppearance } from "@/lib/clerk";

export default function OwnerLoginPage() {
  if (clerkStatus === "missing") return <ShopAccessPage fromSignIn />;
  if (!clerkConfigured) return <ClerkSetupNotice />;
  return (
    <StudioPage section="Shop access">
      <ClerkWidgetFrame>
        <SignedOut>
          <p className="studio-label">Boutique teams</p>
          <h1>
            Shop sign-in
          </h1>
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
