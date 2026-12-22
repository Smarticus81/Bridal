import { getListDressesQueryKey, useCreateLookbook, type DressResponse } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useCommand } from "./data";

export function isStarterGown(dress: DressResponse) {
  return !!dress.frontImageObjectKey?.startsWith("/objects/starter-gowns/");
}

export function StarterGowns({ samples, shopId, unlimited }: { samples: DressResponse[]; shopId: number; unlimited: boolean }) {
  const create = useCreateLookbook();
  const dressIds = samples.map((d) => d.id);
  const start = (present = false) => {
    create.mutate(
      { data: { shopId, dressIds, purpose: "pre_appointment", expiresInDays: 7 } },
      { onSuccess: (book) => window.location.assign("/try/" + encodeURIComponent(book.token) + (present ? "#live" : "")) },
    );
  };

  return (
    <section className="gr gr-starter" aria-labelledby="sample-heading">
      <div className="gr-starter-photos">
        {samples.map((dress) => (
          <figure key={dress.id}>
            <img src={"/api/storage" + dress.frontImageObjectKey} alt={dress.silhouette ?? ""} />
            <figcaption>{dress.styleName}</figcaption>
          </figure>
        ))}
      </div>
      <div>
        <h2 id="sample-heading">Try on a sample gown</h2>
        <p>Choose a gown and upload your photo. {unlimited ? "Admin shop · Unlimited try-ons." : "Each successful try-on uses one shop credit."}</p>
        <div className="gr-row">
          <button
            type="button"
            className="gr-button"
            disabled={create.isPending || create.isSuccess}
            onClick={() => start()}
          >
            {create.isPending || create.isSuccess ? "Opening fitting room…" : "Try it myself"}
          </button>
          <button type="button" className="gr-link" disabled={create.isPending || create.isSuccess} onClick={() => start(true)}>
            Present live
          </button>
          <a className="gr-link" href={"/lookbooks?shop=" + shopId + "&gowns=" + dressIds.join(",")}>
            Share with a bride
          </a>
        </div>
        {create.isError && <p role="alert">Couldn’t open the fitting room. Please try again.</p>}
      </div>
    </section>
  );
}

export function SampleAvailability({ dress, onHide }: { dress: DressResponse; onHide: () => void }) {
  const qc = useQueryClient();
  const save = useCommand();
  const hidden = dress.status === "discontinued";
  return (
    <div className="gr px-4 pb-4">
      <button
        type="button"
        className="gr-link"
        disabled={save.isPending}
        onClick={() =>
          save.mutate(
            {
              action: "editGown",
              dress: dress.id,
              silhouette: dress.silhouette ?? "",
              neckline: dress.neckline ?? "",
              fabric: dress.fabric ?? "",
              price: dress.priceCents ?? null,
              status: hidden ? "special_order" : "discontinued",
            },
            {
              onSuccess: () => {
                if (!hidden) onHide();
                void qc.invalidateQueries({ queryKey: getListDressesQueryKey() });
              },
            },
          )
        }
      >
        {hidden ? "Restore to lookbooks" : "Hide from lookbooks"}
      </button>
      {save.error && <p role="alert">{save.error.message}</p>}
    </div>
  );
}
