import { useState } from "react";
import Papa from "papaparse";
import {
  importDresses,
  useAddDressMedia,
  useListDresses,
  getListDressesQueryKey,
  type DressResponse,
  type ImportDressRow,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useUpload } from "@workspace/object-storage-web";
import { call, useCommand } from "./data";

export function GownEditor({ d }: { d: DressResponse }) {
  const qc = useQueryClient();
  const save = useCommand();
  const [fields, set] = useState({
    silhouette: d.silhouette || "",
    neckline: d.neckline || "",
    fabric: d.fabric || "",
  });
  const [message, say] = useState("");
  const [busy, setBusy] = useState(false);
  const classify = async () => {
    setBusy(true);
    try {
      const result = await call<typeof fields>("shop", { action: "tags", dress: d.id });
      set(result);
      say("Review these suggestions and correct any details before saving.");
    } catch (e) {
      say((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="gr gr-details">
      <summary>Style, price & tags</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          save.mutate(
            {
              action: "editGown",
              dress: d.id,
              ...fields,
              status: values.get("status"),
              price: values.get("price") ? Math.round(Number(values.get("price")) * 100) : null,
            },
            {
              onSuccess: () => {
                say("Details saved");
                void qc.invalidateQueries({ queryKey: getListDressesQueryKey() });
              },
            },
          );
        }}
      >
        {d.tryOnReady && (
          <button type="button" className="gr-link" disabled={busy} onClick={classify}>
            {busy ? "Reading photo…" : "Suggest tags from photo →"}
          </button>
        )}
        {message && <p role="status">{message}</p>}
        {Object.entries(fields).map(([k, v]) => (
          <label key={k}>
            {k}
            <input value={v} maxLength={60} onChange={(e) => set({ ...fields, [k]: e.target.value })} />
          </label>
        ))}
        <label>
          Price in USD
          <input
            name="price"
            type="number"
            min={0}
            max={1000000}
            step=".01"
            defaultValue={d.priceCents == null ? "" : d.priceCents / 100}
          />
        </label>
        <label>
          Availability
          <select name="status" defaultValue={d.status}>
            <option value="in_stock">In stock</option>
            <option value="special_order">Special order</option>
            <option value="discontinued">Discontinued</option>
          </select>
        </label>
        <button className="gr-button" disabled={busy || save.isPending}>
          Save details
        </button>
        {save.error && <p role="alert">{save.error.message}</p>}
      </form>
    </details>
  );
}
export function readCsv(text: string, inventory: DressResponse[]): ImportDressRow[] {
  const parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
    transform: (v) => v.trim(),
  });
  if (
    parsed.errors.length ||
    !parsed.data.length ||
    parsed.data.length > 150 ||
    !parsed.meta.fields?.includes("sku") ||
    !parsed.meta.fields.includes("styleName")
  )
    throw new Error("Use the CSV template with up to 150 gowns per batch.");
  const seen = new Set<string>();
  const rows = parsed.data.map((r, i) => {
    const old = inventory.find((g) => g.sku === r.sku);
    const priceCents = r.priceUSD ? Math.round(Number(r.priceUSD) * 100) : (old?.priceCents ?? undefined);
    const status = r.status || old?.status || "in_stock";
    if (
      !r.sku ||
      !r.styleName ||
      seen.has(r.sku) ||
      !["in_stock", "special_order", "discontinued"].includes(status) ||
      (priceCents !== undefined &&
        (!Number.isSafeInteger(priceCents) || priceCents < 0 || priceCents > 100000000))
    )
      throw new Error("Check the SKU, name, price or status on row " + (i + 2) + ".");
    seen.add(r.sku);
    const out: ImportDressRow = {
      sku: r.sku,
      styleName: r.styleName,
      status: status as ImportDressRow["status"],
      priceCents,
    };
    for (const k of [
      "designer",
      "silhouette",
      "neckline",
      "sleeve",
      "trainLength",
      "fabric",
      "color",
      "sizeRange",
    ] as const)
      out[k] = r[k] || old?.[k] || undefined;
    return out;
  });
  if (new Blob([JSON.stringify(rows)]).size > 92000)
    throw new Error("Split your inventory into smaller batches.");
  return rows;
}
export function Bulk({ slug }: { slug?: string }) {
  const [pending, set] = useState<ImportDressRow[]>([]);
  const [summary, say] = useState("");
  const [busy, wait] = useState(false);
  const [matches, match] = useState<{ file: File; gown?: DressResponse }[]>([]);
  const [issues, report] = useState("");
  const [expanded, setExpanded] = useState(false);
  const catalog = useListDresses(undefined, {
    query: { queryKey: getListDressesQueryKey(), enabled: expanded },
  });
  const qc = useQueryClient();
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: getListDressesQueryKey() });
    await qc.invalidateQueries({ queryKey: ["retail"] });
  };
  const { uploadFile } = useUpload({ purpose: "dress", venueSlug: slug });
  const attach = useAddDressMedia();
  async function csv(file?: File) {
    wait(true);
    set([]);
    say("");
    try {
      if (file && file.size > 1024 * 1024) throw new Error("Use a CSV smaller than 1 MB.");
      const rows = file ? readCsv(await file.text(), catalog.data?.dresses ?? []) : pending;
      const result = await importDresses({ rows, archiveMissing: false, apply: !file });
      if (file) {
        set(rows);
        say(result.summary + " · Review the changes before applying.");
      } else {
        await refresh();
        say("Imported " + result.createCount + " new gowns and updated " + result.updateCount + ".");
      }
    } catch (e) {
      say((e as Error).message || "Check the CSV and try again.");
    } finally {
      wait(false);
    }
  }
  async function upload() {
    wait(true);
    const failed: string[] = [];
    let count = 0;
    for (const { file, gown } of matches) {
      if (!gown || gown.tryOnReady) continue;
      try {
        report("Uploading " + file.name);
        const obj = await uploadFile(file);
        if (!obj) throw new Error();
        await attach.mutateAsync({
          dressId: gown.id,
          data: { objectKey: obj.objectPath, coverage: "front" },
        });
        count++;
      } catch {
        failed.push(file.name);
      }
    }
    match([]);
    report(
      count + " photos added." + (failed.length ? " Check these files and retry — " + failed.join(", ") : ""),
    );
    wait(false);
    await refresh();
  }
  const valid = matches.filter((m) => m.gown && !m.gown.tryOnReady);
  return (
    <details className="gr gr-panel" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>Import inventory & bulk photos</summary>
      <p>Match by SKU. Blank optional columns keep existing details. Missing gowns stay in your catalog.</p>
      <a
        className="gr-link"
        download="glimpse-inventory.csv"
        href={
          "data:text/csv;charset=utf-8," +
          encodeURIComponent(
            "sku,styleName,designer,silhouette,neckline,sleeve,trainLength,fabric,color,sizeRange,priceUSD,status\nJB-014,Linden,,A-line,Sweetheart,,,Lace,Ivory,,1800,in_stock\n",
          )
        }
      >
        Download CSV template ↓
      </a>
      <label>
        1 · Preview inventory
        <input
          type="file"
          accept=".csv"
          disabled={busy || !catalog.data}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void csv(file);
            e.target.value = "";
          }}
        />
      </label>
      <p role="status">{summary}</p>
      {pending.length > 0 && (
        <>
          <div className="gr-scroll">
            {pending.map((g) => (
              <p key={g.sku}>
                {catalog.data?.dresses.some((x) => x.sku === g.sku) ? "Existing" : "New"} · {g.sku} ·{" "}
                {g.styleName} · {g.status}
              </p>
            ))}
          </div>
          <button className="gr-button" onClick={() => void csv()} disabled={busy}>
            Apply reviewed inventory
          </button>
        </>
      )}
      <label>
        2 · Add full-length fronts named by SKU, e.g. JB-014.jpg
        <input
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          disabled={busy || !slug || !catalog.data}
          onChange={(e) => {
            const seen = new Set<number>();
            match(
              Array.from(e.target.files || []).map((file) => {
                const g = catalog.data?.dresses.find((x) => x.sku === file.name.replace(/\.[^.]+$/, ""));
                if (!g || seen.has(g.id)) return { file };
                seen.add(g.id);
                return { file, gown: g };
              }),
            );
            report("");
            e.target.value = "";
          }}
        />
      </label>
      <div className="gr-scroll">
        {matches.map(({ file, gown }, i) => (
          <p key={i}>
            {file.name} ·{" "}
            {gown
              ? gown.tryOnReady
                ? "Already has a front photo"
                : gown.styleName
              : "No unique match, skipped"}
          </p>
        ))}
      </div>
      {valid.length > 0 && (
        <button className="gr-button" disabled={busy} onClick={upload}>
          Upload {valid.length} matched photos
        </button>
      )}
      <p role="status">{issues}</p>
    </details>
  );
}
