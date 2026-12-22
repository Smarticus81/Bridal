import type { ListDressesResponseCatalog } from "@workspace/api-client-react";
import { useState, useEffect } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { ArrowUpRight, CalendarDays, ChevronRight, Check, Heart } from "lucide-react";
import { OrgGate } from "@/components/auth/OrgGate";
import { ShopWorkspace } from "@/components/layout/ShopWorkspace";
import {
  useOverview,
  call,
  useCommand,
  time,
  money,
  score,
  empty,
  type Lead,
  type Overview,
  type Client,
} from "./data";
import Store from "./Store";
const states = ["requested", "contacted", "booked", "visited", "won", "lost"];
const label: Record<string, string> = {
  requested: "New request",
  contacted: "Contacted",
  booked: "Booked",
  visited: "Visited",
  won: "Sold",
  lost: "Closed",
};
function Editor({ lead: l, data: d }: { lead: Lead; data: Overview }) {
  const [stage, setStage] = useState(l.stage);
  const save = useCommand();
  const [product, setProduct] = useState(l.product || l.dress || "");
  const [amount, setAmount] = useState(l.amount ? String(l.amount / 100) : "");
  const [notes, setNotes] = useState(l.notes);
  const shop = d.stores.find((s) => s.id === l.shop);
  const related = d.clients.find((c) => c.email === l.email && c.book === l.book);
  const ids = Array.from(new Set([l.dress, ...(related?.favorites || [])].filter(Boolean)));
  return (
    <details className="gr-record">
      <summary>
        <span>
          <b>{l.name || l.email}</b>
          <small>
            {l.name ? l.email + " · " : ""}
            {shop?.name} · {new Date(l.created).toLocaleDateString()}
          </small>
        </span>
        <span>
          {l.gown || "Gown pending"}
          <small>
            {l.sku} {l.starts && " · " + time(l.starts)}
          </small>
        </span>
        <strong>
          {label[l.stage]} {l.amount ? money(l.amount) : ""}
        </strong>
        <ChevronRight size={17} />
      </summary>
      <div className="gr-pad">
        {related && (
          <p>
            {related.tried} tried · {related.votes} votes · Favorites {related.styles.join(", ") || "pending"}
          </p>
        )}
        <div className="gr-row">
          <a
            className="gr-link"
            href={
              "mailto:" +
              encodeURIComponent(l.email).replace("%40", "@") +
              "?subject=" +
              encodeURIComponent("Your fitting at " + shop?.name)
            }
          >
            Email bride →
          </a>
          <a className="gr-link" href={"/lookbooks?after=1&shop=" + l.shop + "&gowns=" + ids.join(",")}>
            Create follow-up lookbook →
          </a>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (
              l.stage === "won" &&
              stage !== "won" &&
              !confirm("Remove the recorded sale from your totals?")
            )
              return;
            save.mutate({
              action: "deal",
              lead: l.id,
              stage,
              notes,
              product: product ? Number(product) : null,
              amount: amount ? Math.round(Number(amount) * 100) : null,
            });
          }}
        >
          <div className="gr-grid">
            <label>
              Sales stage
              <select
                value={stage}
                onChange={(e) => {
                  setStage(e.target.value);
                  save.reset();
                }}
              >
                {states.map((s) => (
                  <option key={s} value={s}>
                    {label[s]}
                  </option>
                ))}
              </select>
            </label>
            {stage === "won" && (
              <>
                <label>
                  Gown sold
                  <select
                    required
                    value={product}
                    onChange={(e) => {
                      setProduct(e.target.value);
                      save.reset();
                    }}
                  >
                    <option value="">Choose gown</option>
                    {d.inventory.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.style} · {g.sku}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Sale in USD
                  <input
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      save.reset();
                    }}
                    required
                    type="number"
                    min="0.01"
                    max="20000000"
                    step="0.01"
                  />
                </label>
              </>
            )}
          </div>
          <label>
            Stylist notes
            <textarea
              maxLength={2000}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                save.reset();
              }}
              placeholder="Gowns to pull, appointment notes or next steps"
            />
          </label>
          {l.slot && (
            <p>
              Manage reserved times in{" "}
              <a className="gr-link" href="/calendar">
                Calendar
              </a>
              . Changing the stage leaves the reservation in place.
            </p>
          )}
          <button className="gr-button" disabled={save.isPending}>
            {save.isSuccess ? "Saved" : stage === "won" ? "Record sale" : "Save changes"}
          </button>
          {stage === "won" && <small>Tracks a completed sale. No payment will be taken.</small>}
          {save.error && <p role="alert">{save.error.message}</p>}
        </form>
      </div>
    </details>
  );
}
function Pager({ page, more, change }: { page: number; more: boolean; change: (n: number) => void }) {
  if (!page && !more) return null;
  return (
    <nav className="gr-between my-4" aria-label="Pages">
      <button className="gr-link" disabled={!page} onClick={() => change(page - 1)}>
        ← Previous
      </button>
      <span>Page {page + 1}</span>
      <button className="gr-link" disabled={!more} onClick={() => change(page + 1)}>
        Next →
      </button>
    </nav>
  );
}
function Leads({ d: initial }: { d: Overview }) {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [stage, setStage] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search);
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  const filtered = Boolean(page || term || stage);
  const query = useQuery({
    queryKey: ["retail", "requests", page, term, stage],
    enabled: filtered,
    queryFn: () => call<Overview>("shop", { action: "overview", page, search: term, stage }),
    placeholderData: keepPreviousData,
    refetchInterval: 45000,
  });
  const d = filtered ? (query.data ?? initial) : initial;
  const matches = d.leads;
  return (
    <>
      <div className="gr-row">
        <input
          aria-label="Find bride or gown"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          maxLength={128}
          placeholder="Find bride, gown or SKU"
        />
        <select
          aria-label="Filter stage"
          value={stage}
          onChange={(e) => {
            setStage(e.target.value);
            setPage(0);
          }}
        >
          <option value="">All stages</option>
          {states.map((s) => (
            <option key={s} value={s}>
              {label[s]}
            </option>
          ))}
        </select>
      </div>
      {query.isError && filtered && <p role="alert">Unable to refresh requests. Please try again.</p>}
      {(query.isFetching || search !== term) && <p role="status">Finding requests…</p>}
      {matches.map((l) => (
        <Editor key={l.id + ":" + l.stage + ":" + l.amount} lead={l} data={d} />
      ))}
      <Pager page={page} more={d.moreLeads} change={setPage} />
      {!matches.length && (
        <p className="gr-empty">
          {(d.totals?.[0]?.total ?? d.leads.length)
            ? "No matches. Try another name or stage."
            : "Fitting requests and online bookings will appear here."}
        </p>
      )}
    </>
  );
}
export function Setup({ catalog }: { catalog: ListDressesResponseCatalog }) {
  const steps: [string, string, boolean][] = [
    ["Add a gown", "/catalog#add", catalog.ownGowns > 0],
    ["Add a front photo", "/catalog#rack", catalog.ownReady > 0],
    ["Build a lookbook", "/lookbooks", catalog.hasLookbook],
    ["Post fitting times", "/calendar", catalog.hasSlot],
    ["Publish collection", "/storefront", catalog.published],
  ];
  const count = steps.filter((s) => s[2]).length;
  const next = steps.find(([, , done]) => !done);
  if (!next) return null;
  return (
    <section className="gr gr-setup">
      <div className="gr-between">
        <a
          className="gr-next"
          href={next[1]}
          onClick={() => {
            if (next[1].endsWith("#add")) document.querySelector("details#add")?.setAttribute("open", "");
          }}
        >
          {next[0]} <ArrowUpRight size={16} />
        </a>
        <small>
          Boutique setup · {count} of {steps.length}
        </small>
      </div>
      <progress aria-label="Boutique setup" value={count} max={steps.length} />
      <details>
        <summary>All setup steps</summary>
        <div className="gr-row">
          {steps.map(([name, url, done], i) => (
            <a key={name} href={url} data-done={done}>
              {done ? <Check size={14} /> : i + 1} {name}
            </a>
          ))}
        </div>
      </details>
    </section>
  );
}
function ClientLine({ c, d }: { c: Client; d: Overview }) {
  const p = { ...empty, ...c.preferences };
  const related = c.stage
    ? { stage: c.stage }
    : d.leads.find((l) => l.book === c.book && l.email === c.email);
  const matches = d.inventory
    .filter((g) => g.status !== "discontinued")
    .map((g) => ({ ...g, score: score({ ...g, priceCents: g.price }, p) }))
    .filter((g) => g.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
  const ids = Array.from(new Set([...c.favorites, ...matches.map((g) => g.id)]));
  const idea = related
    ? (
        { booked: "Prepare fitting", visited: "Follow up", won: "Sale recorded", lost: "Closed" } as Record<
          string,
          string
        >
      )[related.stage] || "Arrange a time"
    : c.favorites.length
      ? "Invite to a fitting"
      : "Suggest gowns";
  return (
    <div className="gr-client">
      <div>
        <b>{c.email}</b>
        <small>
          {d.stores.find((s) => s.id === c.shop)?.name} · {new Date(c.latest).toLocaleDateString()}
        </small>
        <p>
          {[p.shape, p.neckline, p.fabric, p.budget ? "Up to " + money(p.budget * 100) : ""]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div>
        <b>
          {c.tried} tried · {c.favorites.length} saved · {c.votes} votes
        </b>
        <small>{c.styles.join(", ") || "Choosing favorites"}</small>
      </div>
      <div>
        <strong>{idea}</strong>
        <a
          className="gr-link"
          href={
            "/lookbooks?shop=" +
            c.shop +
            "&gowns=" +
            ids.join(",") +
            (related?.stage === "visited" ? "&after=1" : "")
          }
        >
          Curate {ids.length || ""} gowns →
        </a>
      </div>
    </div>
  );
}
function Dashboard({ d }: { d: Overview }) {
  const { active, booked, won, sold, total } = d.totals?.[0] ?? {
    total: d.leads.length,
    active: d.leads.filter((l) => l.stage === "requested").length,
    booked: d.leads.filter((l) => l.slot || ["booked", "visited", "won"].includes(l.stage)).length,
    won: d.leads.filter((l) => l.stage === "won").length,
    sold: d.leads.reduce((n, l) => n + (l.stage === "won" ? l.amount : 0), 0),
  };
  const upcoming = d.slots.filter((s) => s.lead);
  const [metric, setMetric] = useState("tried");
  const [gownPage, setGownPage] = useState(0);
  const [clientsPage, setClientsPage] = useState(0);
  const briefing = useQuery({
    queryKey: ["retail", "clients", clientsPage],
    enabled: !!clientsPage,
    queryFn: () => call<Overview>("shop", { action: "overview", clientsPage }),
    placeholderData: keepPreviousData,
  });
  const briefingData = clientsPage ? (briefing.data ?? d) : d;
  const amounts = new Map((d.revenue ?? []).map((r) => [r.product, r.amount]));
  const sales = d.inventory.map((g) => ({ ...g, revenue: amounts.get(g.id) ?? 0 }));
  const u = d.usage[0];
  const firstVisit = !total && !d.books.length;
  return (
    <>
      <div className="gr-banner">
        <div>
          <span className="gr-kicker">Your next move</span>
          <h2>
            {active
              ? active + " new fitting " + (active === 1 ? "request" : "requests")
              : upcoming.length
                ? "Prepare the fitting room"
                : firstVisit
                  ? "Explore your sample gowns"
                  : "Invite a bride"}
          </h2>
          <a
            href={active ? "/leads" : upcoming.length ? "/calendar" : firstVisit ? "/catalog" : "/lookbooks"}
          >
            {active
              ? "Open requests"
              : upcoming.length
                ? "See appointments"
                : firstVisit
                  ? "Open catalog"
                  : "Build a lookbook"}{" "}
            <ArrowUpRight size={16} />
          </a>
        </div>
      </div>
      <div className="gr-metrics">
        {[
          ["Fitting leads", total],
          ["Booked or further", booked],
          ["Lead to sale", total ? Math.round((100 * won) / total) + "%" : "—"],
          ["Sales · " + won, money(sold)],
        ].map(([title, value]) => (
          <div key={title}>
            <small>{title}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <p>
        All time · Each fitting request or direct booking counts once. Revenue comes from recorded gown sales.
      </p>
      {u.plan === "admin" ? <p>Admin shop · Unlimited try-ons</p> : u.balance <= u.threshold && (
        <a className="gr-warning" href="/dashboard">
          {u.balance} credits left · Manage usage →
        </a>
      )}
      <div className="gr-between">
        <h2>Appointments</h2>
        <a className="gr-link" href="/calendar">
          Calendar →
        </a>
      </div>
      {!upcoming.length ? (
        <p>No upcoming bookings. Publish availability so brides can reserve a fitting.</p>
      ) : (
        upcoming.slice(0, 4).map((s) => (
          <div className="gr-row gr-line" key={s.id}>
            <CalendarDays size={18} />
            {time(s.starts)} · Room {s.fittingRoom} · {s.email} · {s.gown}
          </div>
        ))
      )}
      <h2>Stylist briefing</h2>
      <p>Only brides who chose to share their activity appear here. Contact them only with permission.</p>
      {briefingData.clients.map((c) => (
        <ClientLine key={c.room} c={c} d={d} />
      ))}
      <Pager page={clientsPage} more={briefingData.moreClients} change={setClientsPage} />
      <h2>Where brides find you</h2>
      {d.funnel.map((f) => (
        <div className="gr-line" key={f.source}>
          <b>{f.source.toUpperCase()}</b> · {f.visits} rooms · {f.engaged} tried on · {f.requests} requested a
          fitting
        </div>
      ))}
      {!d.funnel.length && <p>Publish your store link or QR code to see visits by channel.</p>}
      <div className="gr-between">
        <h2>Gown performance</h2>
        <select
          aria-label="Sort gowns"
          value={metric}
          onChange={(e) => {
            setMetric(e.target.value);
            setGownPage(0);
          }}
        >
          <option value="tried">Most tried</option>
          <option value="revenue">Revenue</option>
          <option value="saves">Favorites</option>
        </select>
      </div>
      {sales
        .sort((a, b) =>
          metric === "tried"
            ? b.tried - a.tried
            : metric === "saves"
              ? b.saves - a.saves
              : b.revenue - a.revenue,
        )
        .slice(gownPage * 20, (gownPage + 1) * 20)
        .map((g) => (
          <div key={g.id} className="gr-between gr-line">
            <span>
              {g.style} · {g.sku}
            </span>
            <span className="gr-row">
              {g.tried} tried <Heart size={14} /> {g.saves} <b>{money(g.revenue)}</b>
            </span>
          </div>
        ))}
      <Pager page={gownPage} more={(gownPage + 1) * 20 < sales.length} change={setGownPage} />
    </>
  );
}
function Content() {
  const { data: d, error, refetch } = useOverview();
  const path = location.pathname;
  const section =
    path === "/calendar"
      ? "Fitting calendar"
      : path === "/storefront"
        ? "Storefront"
        : path === "/leads"
          ? "Fitting requests"
          : "Sales overview";
  return (
    <ShopWorkspace section={section}>
      <div className="gr">
        <div className="gr-between">
          <h1>{section}</h1>
          <button className="gr-link" onClick={() => void refetch()}>
            Refresh
          </button>
        </div>
        {error && <p role="alert">{error.message}</p>}
        {!d && !error && <p>Opening your shop…</p>}
        {d &&
          (path === "/leads" ? (
            <Leads d={d} />
          ) : path === "/sales" ? (
            <Dashboard d={d} />
          ) : (
            <Store d={d} calendar={path === "/calendar"} />
          ))}
      </div>
    </ShopWorkspace>
  );
}
export default function Sales() {
  return (
    <OrgGate>
      <Content />
    </OrgGate>
  );
}
