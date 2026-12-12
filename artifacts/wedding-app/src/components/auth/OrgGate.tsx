import { StudioPage } from "@/components/layout/StudioPage";
import { useEffect, useState, type ReactNode } from "react";
import {
  ClerkFailed,
  ClerkLoaded,
  ClerkLoading,
  CreateOrganization,
  useOrganization,
  useOrganizationList,
  useUser,
} from "@clerk/clerk-react";
import { getShopSession } from "@workspace/api-client-react";
import { useQuery } from "@tanstack/react-query";
import { Redirect } from "wouter";
import { useLocation } from "wouter";
import { Loader2 } from "lucide-react";
import {
  clerkConfigured,
  emailSignIn,
  clerkExpectedDomain,
  clerkStatus,
  studioAppearance,
} from "@/lib/clerk";

export function ClerkSetupNotice() {
  const registeredAddress = clerkStatus === "domain-mismatch" && clerkExpectedDomain
    ? `https://${clerkExpectedDomain}${window.location.pathname}` : null;
  return <StudioPage section="Shop workspace">
    <p className="studio-label">Boutique access</p><h1>Your shop workspace</h1>
    <p>{registeredAddress ? "Sign in at your shop’s registered address to manage your catalog, lookbooks and fitting requests." : "Shop sign-in is currently unavailable. You can explore the sales workflow in the sample workspace."}</p>
    {registeredAddress && <a className="studio-action" href={registeredAddress}>Open shop sign-in ↗</a>}
    {clerkStatus === "missing" && <a className="studio-action" href="/create-venue">Request shop access ↗</a>}
    <a className="workspace-demo-link" href="/demo">
      <img src="/aislework/workspace.webp" alt="Aislework catalog with two sample gowns and a private lookbook draft"/>
      <span>Enter the demo workspace <b aria-hidden="true">↗</b></span>
    </a>
  </StudioPage>;
}

function ClerkConnectionFailed() {
  return (
    <div className="relative w-full max-w-md bg-card p-8 text-center">

      <p className="mono-label mb-4 text-rose">Connection issue</p>
      <h2 className="font-display text-xl font-medium mb-3">Sign-in couldn't load</h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        We couldn't reach the sign-in service. Check your connection or any
        content blockers, then reload.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-6 inline-flex h-11 items-center justify-center bg-rose px-6 text-sm font-medium text-rose-foreground transition-colors hover:bg-rose-hover"
      >
        Reload
      </button>
    </div>
  );
}

function ClerkWidgetSpinner() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="flex flex-col items-center gap-4 py-10">
      <Loader2 className="h-8 w-8 animate-spin text-rose" />
      {slow && (
        <p className="max-w-xs text-center text-sm text-muted-foreground">
          Still connecting to the sign-in service… if this persists, check your
          connection or reload the page.
        </p>
      )}
    </div>
  );
}

/**
 * Wraps a Clerk widget (SignIn/SignUp) so the user always sees something:
 * a spinner while clerk-js loads, a retry card if it fails to load, and the
 * widget itself once ready. Without this the auth pages render an empty
 * main area for as long as clerk-js takes — or forever, if it errors.
 */
export function ClerkWidgetFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <ClerkLoading>
        <ClerkWidgetSpinner />
      </ClerkLoading>
      <ClerkFailed>
        <ClerkConnectionFailed />
      </ClerkFailed>
      <ClerkLoaded>{children}</ClerkLoaded>
    </>
  );
}

function CenteredSpinner() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <Loader2 className="h-10 w-10 animate-spin text-rose" />
    </div>
  );
}

/**
 * Members sign in to their own profile but always work inside one billing
 * organization. This gate: redirects signed-out visitors to /login,
 * auto-activates the user's single organization membership, and asks brand-new
 * users to name their organization once (Clerk Billing attaches to it).
 */
export function OrgGate({ children }: { children: ReactNode }) {
  if (emailSignIn) return <EmailGate>{children}</EmailGate>;
  if (!clerkConfigured) return <ClerkSetupNotice />;
  return <SignedInOrgGate>{children}</SignedInOrgGate>;
}

export function useShopAccount() {
  return useQuery({
    queryKey: ["shop-session"],
    queryFn: async () => {
      try { return await getShopSession(); }
      catch (error) {
        if (error instanceof Error && "status" in error && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 30000,
  });
}

export function EmailGate({ children, signedOut }: { children: ReactNode; signedOut?: ReactNode }) {
  const session = useShopAccount();
  if (session.isPending) return <CenteredSpinner />;
  if (session.isError) return <ClerkConnectionFailed />;
  if (!session.data) return signedOut ?? <Redirect to="/login" />;
  return <>{children}</>;
}

function SignedInOrgGate({ children }: { children: ReactNode }) {
  const [, setLocation] = useLocation();
  const { isLoaded: userLoaded, isSignedIn } = useUser();
  const { organization, isLoaded: orgLoaded } = useOrganization();
  const { isLoaded: listLoaded, userMemberships, setActive } = useOrganizationList({
    userMemberships: { infinite: false },
  });

  useEffect(() => {
    if (userLoaded && !isSignedIn) {
      setLocation("/login");
    }
  }, [userLoaded, isSignedIn, setLocation]);

  // One user → one organization: activate the sole membership automatically.
  useEffect(() => {
    if (!listLoaded || organization || !setActive) return;
    const first = userMemberships?.data?.[0];
    if (first) {
      void setActive({ organization: first.organization.id });
    }
  }, [listLoaded, organization, setActive, userMemberships?.data]);

  if (!userLoaded || !orgLoaded || !listLoaded) {
    // While clerk-js is loading, spin; if it failed to load, say so instead
    // of spinning forever.
    return (
      <>
        <ClerkFailed>
          <div className="grain relative min-h-screen bg-background text-foreground flex items-center justify-center px-6">
            <ClerkConnectionFailed />
          </div>
        </ClerkFailed>
        <ClerkLoading>
          <CenteredSpinner />
        </ClerkLoading>
        <ClerkLoaded>
          <CenteredSpinner />
        </ClerkLoaded>
      </>
    );
  }
  if (!isSignedIn) return <CenteredSpinner />;

  if (!organization) {
    const hasMembership = (userMemberships?.data?.length ?? 0) > 0;
    if (hasMembership) return <CenteredSpinner />;
    return (
      <div className="grain relative min-h-screen bg-background text-foreground flex flex-col items-center justify-center gap-8 px-6 py-16">
        <div className="text-center max-w-md">
          <p className="mono-label mb-4 text-rose">Team setup</p>
          <h1 className="font-display text-3xl font-medium mb-3">Name your business</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Your team will share a catalog and billing account.
          </p>
        </div>
        <CreateOrganization
          appearance={studioAppearance}
          skipInvitationScreen
          hideSlug
        />
      </div>
    );
  }

  return <>{children}</>;
}
