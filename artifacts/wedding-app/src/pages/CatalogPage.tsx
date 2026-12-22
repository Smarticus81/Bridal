import { isStarterGown, SampleAvailability, StarterGowns } from "../retail/StarterGowns";
import { Bulk, GownEditor } from "../retail/Inventory";
import { Setup } from "../retail/Sales";
import { ShopWorkspace } from "@/components/layout/ShopWorkspace";
import { useState, useEffect } from "react";
import { useQueryClient, keepPreviousData } from "@tanstack/react-query";
import {
  useListDresses,
  type DressMediaCoverage,
  useCreateDress,
  useAddDressMedia,
  useGetOrganization,
  getListDressesQueryKey,
} from "@workspace/api-client-react";
import { useUpload } from "@workspace/object-storage-web";
import { OrgGate } from "@/components/auth/OrgGate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

/**
 * Consultant console — the catalog (spec §7). A light surface (§8: light where
 * you read data). Lists the shop's dresses with try-on readiness shown
 * prominently (a dress with no front photo can't be tried on), and a quick
 * add-a-dress form. Deeper import (CSV dry-run) and image ingestion attach here.
 */

const STATUSES = ["in_stock", "special_order", "discontinued"] as const;

function CatalogContent() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [shortlist, setShortlist] = useState<number[]>([]);
  const [filterStatus, setFilterStatus] = useState<"" | (typeof STATUSES)[number]>("");
  const [filterSilhouette, setFilterSilhouette] = useState("");
  const [tryOnReadyOnly, setTryOnReadyOnly] = useState(false);

  const [term, setTerm] = useState("");
  const [shape, setShape] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTerm(query.trim());
      setShape(filterSilhouette.trim());
      setPage(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, filterSilhouette]);
  const params = {
    page,
    ...(term ? { search: term } : {}),
    ...(filterStatus ? { status: filterStatus } : {}),
    ...(shape ? { silhouette: shape } : {}),
    ...(tryOnReadyOnly ? { tryOnReadyOnly: true } : {}),
  };
  const hasFilters = Boolean(filterStatus || filterSilhouette.trim() || query.trim() || tryOnReadyOnly);
  const dressesQuery = useListDresses(params, {
    query: { queryKey: getListDressesQueryKey(params), placeholderData: keepPreviousData },
  });
  const loadingResults =
    dressesQuery.isPlaceholderData || shape !== filterSilhouette.trim() || term !== query.trim();
  const createDress = useCreateDress();
  const addDressMedia = useAddDressMedia();
  const orgQuery = useGetOrganization();
  const shopSlug = orgQuery.data?.venues?.[0]?.slug;
  const { uploadFile } = useUpload({ purpose: "dress", venueSlug: shopSlug });

  const [uploadingId, setUploadingId] = useState<number | null>(null);

  const [views, setViews] = useState<Record<number, DressMediaCoverage>>({});
  const uploadView = async (dressId: number, file: File | undefined, coverage: DressMediaCoverage) => {
    if (!file || !shopSlug) return;
    setUploadingId(dressId);
    try {
      const result = await uploadFile(file);
      if (!result) throw new Error("upload failed");
      await addDressMedia.mutateAsync({
        dressId,
        data: { objectKey: result.objectPath, coverage },
      });
      toast({ title: "Reference added", description: `Saved the ${coverage.replace("_", " ")} view.` });
      queryClient.invalidateQueries({ queryKey: getListDressesQueryKey() });
    } catch {
      toast({
        title: "Couldn't add that photo",
        description: "Use a clear, high-resolution full-length front photo.",
        variant: "destructive",
      });
    } finally {
      setUploadingId(null);
    }
  };

  const [sku, setSku] = useState("");
  const [styleName, setStyleName] = useState("");
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("in_stock");

  const catalog = dressesQuery.data?.catalog;
  const dresses = dressesQuery.data?.dresses ?? [];
  const total = catalog?.total ?? dresses.length;
  const pages = Math.ceil(total / (catalog?.pageSize ?? 24));
  const displayedPage = Math.max(0, Math.min(page, pages - 1));
  useEffect(() => {
    if (catalog && !loadingResults && page !== displayedPage) setPage(displayedPage);
  }, [catalog, loadingResults, page, displayedPage]);
  useEffect(() => {
    const open = () => {
      const panel = document.getElementById("add");
      if (location.hash === "#add" && panel instanceof HTMLDetailsElement) {
        panel.open = true;
        panel.scrollIntoView({ block: "start" });
        document.getElementById("sku")?.focus({ preventScroll: true });
      }
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  const ownGowns = dresses.filter((dress) => !isStarterGown(dress));
  const ownReady =
    catalog?.ownReady ?? ownGowns.filter((d) => d.tryOnReady && d.status !== "discontinued").length;
  const samples =
    catalog?.samples ??
    dresses.filter((d) => isStarterGown(d) && d.tryOnReady && d.status !== "discontinued");
  const sampleShop = orgQuery.data?.venues.find((shop) => samples.some((d) => d.shopIds.includes(shop.id)));
  const notReady = catalog?.missingFront ?? dresses.filter((d) => !d.tryOnReady).length;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!sku.trim() || !styleName.trim()) return;
    createDress.mutate(
      { data: { sku: sku.trim(), styleName: styleName.trim(), status } },
      {
        onSuccess: () => {
          toast({ title: "Dress added", description: `${styleName} is in your catalog.` });
          setQuery("");
          setTerm("");
          setShape("");
          setPage(0);
          setFilterStatus("");
          setTryOnReadyOnly(false);
          setFilterSilhouette("");
          setSku("");
          setStyleName("");
          queryClient.invalidateQueries({ queryKey: getListDressesQueryKey() });
        },
        onError: () => {
          toast({
            title: "Couldn't add that dress",
            description: "That SKU may already be in your catalog.",
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
    <ShopWorkspace section="Gown catalog">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">Gown catalog</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {total} gown{total === 1 ? "" : "s"}
            {notReady > 0 && (
              <span className="ml-2 rounded-none bg-amber-100 px-2 py-0.5 text-amber-800">
                {notReady} missing a front photo
              </span>
            )}
          </p>
        </div>
        {!shortlist.length && ownReady > 0 && (
          <p className="text-sm text-muted-foreground">Select a gown to start a lookbook.</p>
        )}
      </header>
      {!hasFilters &&
        sampleShop &&
        (ownReady ? (
          <details className="gr gr-details">
            <summary>Try sample gowns</summary>
            <StarterGowns samples={samples} shopId={sampleShop.id} unlimited={orgQuery.data?.organization.plan === "admin"} />
          </details>
        ) : (
          <StarterGowns samples={samples} shopId={sampleShop.id} unlimited={orgQuery.data?.organization.plan === "admin"} />
        ))}
      {!hasFilters && catalog && <Setup catalog={catalog} />}
      <Bulk slug={shopSlug} />

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search gowns"
          maxLength={128}
          placeholder="Gown, SKU or designer"
          className="h-10 min-w-48 flex-1"
        />
        <select
          aria-label="Filter by status"
          value={filterStatus}
          onChange={(e) => {
            setFilterStatus(e.target.value as "" | (typeof STATUSES)[number]);
            setPage(0);
          }}
          className="h-9 rounded-md border border-input bg-card px-3 text-sm"
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.replace("_", " ")}
            </option>
          ))}
        </select>
        <Input
          aria-label="Filter by silhouette"
          value={filterSilhouette}
          onChange={(e) => setFilterSilhouette(e.target.value)}
          placeholder="Silhouette (e.g. A-line)"
          className="h-9 w-56"
        />
        <label className="flex items-center gap-2 text-sm text-neutral-600">
          <input
            type="checkbox"
            checked={tryOnReadyOnly}
            onChange={(e) => {
              setTryOnReadyOnly(e.target.checked);
              setPage(0);
            }}
          />
          Try-on ready only
        </label>
        {hasFilters && (
          <button
            type="button"
            className="text-sm text-muted-foreground underline"
            onClick={() => {
              setQuery("");
              setTerm("");
              setShape("");
              setPage(0);
              setFilterStatus("");
              setFilterSilhouette("");
              setTryOnReadyOnly(false);
            }}
          >
            Clear
          </button>
        )}
      </div>

      <details
        className="catalog-add"
        id="add"
        open={
          location.hash === "#add" || (!hasFilters && !dresses.length && dressesQuery.isSuccess) || undefined
        }
      >
        <summary>Add a gown</summary>
        <form
          onSubmit={submit}
          className="mb-10 grid grid-cols-1 gap-4 rounded-sm border border-border bg-card p-5 sm:grid-cols-4"
        >
          <div className="sm:col-span-1">
            <Label htmlFor="sku">SKU</Label>
            <Input id="sku" value={sku} onChange={(e) => setSku(e.target.value)} placeholder="AUR-2027" />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="style">Style name</Label>
            <Input
              id="style"
              value={styleName}
              onChange={(e) => setStyleName(e.target.value)}
              placeholder="Aurora"
            />
          </div>
          <div className="sm:col-span-1">
            <Label htmlFor="status">Status</Label>
            <select
              id="status"
              value={status}
              onChange={(e) => setStatus(e.target.value as (typeof STATUSES)[number])}
              className="mt-1 h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.replace("_", " ")}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-4">
            <Button type="submit" disabled={createDress.isPending || !sku.trim() || !styleName.trim()}>
              {createDress.isPending ? "Adding…" : "Add dress"}
            </Button>
          </div>
        </form>
      </details>

      {dressesQuery.isLoading && <p className="text-muted-foreground">Loading your catalog…</p>}
      {dressesQuery.isError && (
        <p role="alert" className="console-empty">
          Your catalog could not be loaded.{" "}
          <button className="underline" onClick={() => dressesQuery.refetch()}>
            Retry
          </button>
        </p>
      )}
      {dresses.length === 0 && !dressesQuery.isLoading && !dressesQuery.isError && (
        <p className="console-empty">
          {hasFilters
            ? "No gowns match these filters."
            : "Your rack is empty. Add a gown above, then upload a front photo to make it available for try-on."}
        </p>
      )}

      {shortlist.length > 0 && (
        <div className="selection-bar">
          <a href={"/lookbooks?gowns=" + shortlist.join(",")}>
            Build lookbook with {shortlist.length} selected →
          </a>
          <button type="button" onClick={() => setShortlist([])}>
            Clear selection
          </button>
        </div>
      )}
      {loadingResults && (
        <p className="text-sm text-muted-foreground" role="status">
          Finding gowns…
        </p>
      )}
      <ul id="rack" aria-busy={loadingResults} className="stock-list">
        {dresses.map((dress) => (
          <li key={dress.id} className={shortlist.includes(dress.id) ? "stock-selected" : ""}>
            <label className="stock-front">
              {dress.frontImageObjectKey ? (
                <img src={"/api/storage" + dress.frontImageObjectKey} loading="lazy" alt="" />
              ) : (
                <span>Front photo needed</span>
              )}
              {dress.tryOnReady && dress.status !== "discontinued" && (
                <input
                  type="checkbox"
                  aria-label={"Select " + dress.styleName}
                  checked={shortlist.includes(dress.id)}
                  onChange={() =>
                    setShortlist((ids) =>
                      ids.includes(dress.id) ? ids.filter((id) => id !== dress.id) : [...ids, dress.id],
                    )
                  }
                />
              )}
            </label>
            <div className="p-4">
              <p className="stock-name">{dress.styleName}</p>
              <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                {dress.sku}
                {dress.sizeRange ? ` · ${dress.sizeRange}` : ""}
                {isStarterGown(dress)
                  ? dress.status === "discontinued"
                    ? " · Hidden sample"
                    : " · Sample gown"
                  : ` · ${dress.status.replace("_", " ")}`}
              </p>
            </div>
            {isStarterGown(dress) ? (
              <SampleAvailability
                dress={dress}
                onHide={() => setShortlist((ids) => ids.filter((id) => id !== dress.id))}
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 px-4 pb-4">
                  <select
                    className="min-w-0 flex-1 rounded border border-input bg-card p-2 text-xs"
                    aria-label={`Reference angle for ${dress.styleName}`}
                    value={views[dress.id] ?? (dress.tryOnReady ? "detail" : "front")}
                    onChange={(e) => setViews({ ...views, [dress.id]: e.target.value as DressMediaCoverage })}
                  >
                    <option value="front">Full-length front</option>
                    <option value="back">Full-length back</option>
                    <option value="detail">Lace / neckline</option>
                    <option value="fabric">Fabric close-up</option>
                    <option value="on_model">On model</option>
                  </select>
                  <label className="relative cursor-pointer rounded border border-input px-2 py-2 text-xs has-[:focus-visible]:ring-2">
                    {uploadingId === dress.id ? "Uploading…" : "Add photo"}
                    <input
                      aria-label={`Upload reference for ${dress.styleName}`}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      disabled={!shopSlug || uploadingId !== null}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        void uploadView(
                          dress.id,
                          file,
                          views[dress.id] ?? (dress.tryOnReady ? "detail" : "front"),
                        );
                      }}
                    />
                  </label>
                </div>
                <GownEditor d={dress} />
              </>
            )}
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <nav aria-label="Gown pages" className="gr gr-between my-8">
          <button
            type="button"
            className="gr-link"
            disabled={loadingResults || !displayedPage}
            onClick={() => {
              setPage(displayedPage - 1);
              document.getElementById("rack")?.scrollIntoView();
            }}
          >
            ← Previous
          </button>
          <span aria-live="polite">
            {displayedPage + 1} / {pages}
          </span>
          <button
            type="button"
            className="gr-link"
            disabled={loadingResults || displayedPage + 1 >= pages}
            onClick={() => {
              setPage(displayedPage + 1);
              document.getElementById("rack")?.scrollIntoView();
            }}
          >
            Next →
          </button>
        </nav>
      )}
    </ShopWorkspace>
  );
}

export default function CatalogPage() {
  return (
    <OrgGate>
      <CatalogContent />
    </OrgGate>
  );
}
