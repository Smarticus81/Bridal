import { isStarterGown } from "../retail/StarterGowns";
import { Invite } from "../retail/Invite";
import { useCommand, useOverview } from "../retail/data";
import { ShopWorkspace } from "@/components/layout/ShopWorkspace";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetOrganization,
  useListDresses,
  useListLookbooks,
  useCreateLookbook,
  getListDressesQueryKey,
  getListLookbooksQueryKey,
} from "@workspace/api-client-react";
import { OrgGate } from "@/components/auth/OrgGate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCopyMessage } from "@/hooks/use-copy-message";
import { useToast } from "@/hooks/use-toast";

const PURPOSES = [
  { value: "pre_appointment", label: "Before an appointment" },
  { value: "post_appointment", label: "After an appointment" },
  { value: "open_catalog", label: "Open catalog" },
] as const;

function LookbooksContent() {
  const { toast } = useToast();
  const query = new URLSearchParams(location.search);
  const [name, setName] = useState("");
  const [createdId, setCreatedId] = useState(0);
  const overview = useOverview();
  const revoke = useCommand();
  const queryClient = useQueryClient();
  const orgQuery = useGetOrganization();
  const dressesQuery = useListDresses(undefined, { query: { queryKey: getListDressesQueryKey() } });
  const lookbooksQuery = useListLookbooks();
  const createLookbook = useCreateLookbook();

  const shops = orgQuery.data?.venues ?? [];
  const dresses = (dressesQuery.data?.dresses ?? []).filter(
    (d) => d.tryOnReady && d.status !== "discontinued",
  );
  const ownGowns = dresses.filter((d) => !isStarterGown(d));
  const lookbooks = lookbooksQuery.data?.lookbooks ?? [];

  const [shopId, setShopId] = useState<number | "">(Number(query.get("shop")) || "");
  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number]["value"]>(
    query.has("after") ? "post_appointment" : query.has("open") ? "open_catalog" : "pre_appointment",
  );
  const [expiresInDays, setExpiresInDays] = useState(query.has("open") ? 365 : 14);
  const [selected, setSelected] = useState<Set<number>>(() => {
    const ids = new URLSearchParams(window.location.search).get("gowns") ?? "";
    return new Set(ids.split(",").filter(Boolean).map(Number));
  });
  // Only submit items that are still available in the signed-in shop’s catalog.
  const chosen = dresses.filter((d) => selected.has(d.id));
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);

  const toggle = (id: number) => {
    setCreatedUrl(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const effectiveShopId = shops.find((shop) => shop.id === shopId)?.id ?? shops[0]?.id;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!effectiveShopId || chosen.length === 0) {
      toast({ title: "Add a shop and at least one dress", variant: "destructive" });
      return;
    }
    createLookbook.mutate(
      {
        data: {
          shopId: effectiveShopId,
          purpose,
          brideName: purpose === "open_catalog" ? undefined : name.trim() || undefined,
          expiresInDays,
          dressIds: chosen.map((d) => d.id),
        },
      },
      {
        onSuccess: (res) => {
          setCreatedId(res.id);
          void overview.refetch();
          setCreatedUrl(res.url);
          setSelected(new Set());
          toast({ title: "Private link ready", description: `${res.dressCount} gowns in this lookbook.` });
          queryClient.invalidateQueries({ queryKey: getListLookbooksQueryKey() });
        },
        onError: () => toast({ title: "Couldn't create the lookbook", variant: "destructive" }),
      },
    );
  };

  const guideUrl = new URL("/bride-guide", window.location.origin).href;
  const copyMessage = useCopyMessage();
  function copyInvitation(link: string) {
    const message = `Here’s your private gown lookbook: ${link}\nChoose any gown to see it on you. These two short videos show how to take your photo, try more dresses, and request a fitting: ${guideUrl}`;
    return copyMessage(message);
  }

  return (
    <ShopWorkspace section="Lookbooks">
      <h1 className="text-3xl font-semibold">Lookbooks</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Select gowns, set an expiry and copy the invitation.
      </p>

      <form onSubmit={submit} className="mt-6 rounded-sm border border-border bg-card p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <div>
            <Label htmlFor="shop">Shop</Label>
            <select
              id="shop"
              value={effectiveShopId ?? ""}
              onChange={(e) => setShopId(e.target.value ? Number(e.target.value) : "")}
              className="mt-1 h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
            >
              {shops.length === 0 && <option value="">No shops yet</option>}
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="purpose">Purpose</Label>
            <select
              id="purpose"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value as typeof purpose)}
              className="mt-1 h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
            >
              {PURPOSES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="days">Link expires in (days)</Label>
            <Input
              id="days"
              type="number"
              min={1}
              max={365}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Math.max(1, Number(e.target.value)))}
            />
          </div>
        </div>

        {purpose !== "open_catalog" && (
          <label className="gr-name">
            Bride’s first name (optional)
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </label>
        )}
        <button
          type="button"
          className="gr-link"
          onClick={() => setSelected(new Set((ownGowns.length ? ownGowns : dresses).map((d) => d.id)))}
        >
          {ownGowns.length && ownGowns.length < dresses.length
            ? "Select all except samples"
            : "Select all ready gowns"}
        </button>
        <div className="mt-5">
          <p className="text-sm font-medium text-neutral-700">Gowns · {chosen.length} selected</p>
          <div className="book-picker">
            {dresses.map((d) => (
              <label key={d.id} className="flex cursor-pointer items-center gap-3 p-2 text-sm">
                <input type="checkbox" checked={selected.has(d.id)} onChange={() => toggle(d.id)} />
                {d.frontImageObjectKey && (
                  <img src={"/api/storage" + d.frontImageObjectKey} alt="" loading="lazy" />
                )}
                <span>
                  {d.styleName}
                  <small className="block text-muted-foreground">{d.sku}</small>
                </span>
              </label>
            ))}
            {dressesQuery.isPending && <p>Loading gowns…</p>}
            {dressesQuery.isError && (
              <button type="button" className="underline" onClick={() => dressesQuery.refetch()}>
                Reload gowns
              </button>
            )}
            {dressesQuery.isSuccess && dresses.length === 0 && (
              <a className="text-sm underline" href="/catalog">
                Add a gown and a front photo →
              </a>
            )}
          </div>
        </div>

        <div className="mt-5">
          <Button type="submit" disabled={createLookbook.isPending || !effectiveShopId || !chosen.length}>
            {createLookbook.isPending ? "Creating link…" : "Send lookbook"}
          </Button>
        </div>

        {createdUrl && (
          <div role="status" className="invitation-ready">
            <strong>Link ready. Paste it into a text or email to your bride.</strong>
            <div className="flex flex-wrap items-center gap-4">
              <button
                className="bg-primary px-3 py-2 text-primary-foreground"
                type="button"
                onClick={() => copyInvitation(createdUrl)}
              >
                Copy invitation and bride videos
              </button>
              <button className="underline" type="button" onClick={() => copyMessage(createdUrl)}>
                Copy link only
              </button>
              <a href={createdUrl} className="underline" target="_blank" rel="noreferrer">
                Preview ↗
              </a>
            </div>
            <Invite book={createdId} link={createdUrl} />
            {purpose === "open_catalog" && (
              <a className="gr-link" href="/storefront">
                Publish to storefront ↗
              </a>
            )}
          </div>
        )}
      </form>

      <section className="guide-share">
        <h2>Videos for your brides</h2>
        <p>Photo tips, virtual try-ons and fitting requests.</p>
        <div>
          <a href="/bride-guide" target="_blank" rel="noreferrer">
            Watch the bride guides ↗
          </a>
          <button type="button" onClick={() => copyMessage(guideUrl)}>
            Copy guide link
          </button>
        </div>
      </section>
      <section className="mt-12">
        <h2 className="text-lg font-semibold">Private links</h2>
        {lookbooks.length === 0 ? (
          <p className="console-empty">Your links will appear here.</p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-200">
            {lookbooks.map((lb) => (
              <li key={lb.id} className="flex items-center justify-between py-3">
                <div>
                  <p className="font-mono text-xs text-muted-foreground">
                    Collection {lb.id} ·{" "}
                    {overview.data?.books.find((b) => b.id === lb.id)?.name ||
                      lb.purpose.replaceAll("_", " ")}
                  </p>
                  <p className="text-sm text-neutral-700">
                    {orgQuery.data?.organization.plan === "admin" ? "Unlimited try-ons" : `${lb.creditsUsed} shop credits used`} · expires {new Date(lb.expiresAt).toLocaleDateString()}
                  </p>
                  {lb.usable && lb.id !== createdId && (
                    <>
                      <Invite book={lb.id} link={location.origin + "/try/" + lb.token} />
                      <button
                        className="gr-link"
                        disabled={revoke.isPending}
                        onClick={() => {
                          if (confirm("Close this invitation and its shared shortlist?"))
                            revoke.mutate(
                              { action: "revoke", book: lb.id },
                              {
                                onSuccess: () => {
                                  setCreatedUrl(null);
                                  void lookbooksQuery.refetch();
                                },
                                onError: (err) => toast({ title: err.message }),
                              },
                            );
                        }}
                      >
                        Close link
                      </button>{" "}
                      ·{" "}
                    </>
                  )}
                  {lb.usable && (
                    <button
                      type="button"
                      className="mt-2 text-sm underline"
                      onClick={() => copyInvitation(new URL("/try/" + lb.token, window.location.origin).href)}
                    >
                      Copy invitation and bride videos
                    </button>
                  )}
                </div>
                <span
                  className={`rounded-none px-3 py-1 text-xs font-medium ${
                    lb.usable ? "bg-emerald-100 text-emerald-800" : "bg-neutral-200 text-neutral-600"
                  }`}
                >
                  {lb.usable ? "Active" : lb.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </ShopWorkspace>
  );
}

export default function LookbooksPage() {
  return (
    <OrgGate>
      <LookbooksContent />
    </OrgGate>
  );
}
