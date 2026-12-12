import { ShopWorkspace } from "@/components/layout/ShopWorkspace";
import { useListLeads, getListLeadsQueryKey } from "@workspace/api-client-react";
import { OrgGate } from "@/components/auth/OrgGate";

/**
 * Consultant console — leads (spec §6.5). A light data surface listing brides
 * who requested an appointment.
 */

function LeadsContent() {
  const leadsQuery = useListLeads({ query: { queryKey: getListLeadsQueryKey() } });
  const leads = leadsQuery.data?.leads ?? [];

  return (
    <ShopWorkspace section="Fitting requests">
      <h1 className="text-3xl font-semibold">Fitting requests</h1>
      <p className="mt-1 text-sm text-muted-foreground">Email a bride to arrange her appointment.</p>

      {leadsQuery.isLoading && <p className="mt-6 text-muted-foreground">Loading…</p>}
      {leadsQuery.isError && (
        <p role="alert">
          Fitting requests could not be loaded.{" "}
          <button onClick={() => leadsQuery.refetch()} className="underline">
            Retry
          </button>
        </p>
      )}
      {leads.length === 0 && !leadsQuery.isLoading && !leadsQuery.isError && (
        <div className="console-empty">
          <h2>Your inbox is clear</h2>
          <p>Requests appear here when brides share their details after a virtual try-on.</p>
          <a href="/lookbooks">Open lookbooks →</a>
        </div>
      )}

      {leads.length > 0 && (
        <ul className="shop-inbox">
          {leads.map((lead) => (
            <li key={lead.id}>
              <div>
                <small>{new Date(lead.createdAt).toLocaleDateString()}</small>
                <strong>{lead.name || lead.email}</strong>
                {lead.name && <span>{lead.email}</span>}
                {lead.phone && <span>{lead.phone}</span>}
              </div>
              <div>
                <small>Requested gown</small>
                <strong>{lead.gown ?? "Unspecified"}</strong>
                {lead.sku && <span>{lead.sku}</span>}
              </div>
              <a
                className="studio-action"
                href={
                  "mailto:" +
                  encodeURIComponent(lead.email).replace("%40", "@") +
                  "?subject=" +
                  encodeURIComponent("Your bridal fitting" + (lead.gown ? " · " + lead.gown : ""))
                }
              >
                Email bride ↗
              </a>
            </li>
          ))}
        </ul>
      )}
    </ShopWorkspace>
  );
}

export default function LeadsPage() {
  return (
    <OrgGate>
      <LeadsContent />
    </OrgGate>
  );
}
