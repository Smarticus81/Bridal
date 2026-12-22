import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Heart, Trash2 } from "lucide-react";
import { getGetSessionByTokenQueryKey, useForgetTryonLook } from "@workspace/api-client-react";
import {
  call,
  clearKey,
  copy,
  empty,
  filters,
  privateKey,
  time,
  type Pref,
  type Room,
  type Look,
} from "./data";

export function useCloset(token: string, enabled = true) {
  const owner = privateKey(token);
  const queryKey = ["closet", token, owner];
  const via = new URLSearchParams(location.search).get("via") || "invite";
  const source = ["website", "social", "qr", "store"].includes(via) ? via : "invite";
  const request = (body: object) => call<Room>("room", { owner, token, ...body });
  const qc = useQueryClient();
  const query = useQuery({
    queryKey,
    enabled,
    queryFn: () => request({ action: "open", source }),
    refetchInterval: (q) => (q.state.data?.looks.some((l) => l.status === "processing") ? 4500 : 30000),
    retry: 1,
  });
  const update = useMutation({
    mutationFn: request,
    onSuccess: (r) => qc.setQueryData(queryKey, r),
    onError: () => void query.refetch(),
  });
  const dropLook = (removed: string) => {
    qc.removeQueries({ queryKey: getGetSessionByTokenQueryKey(removed), exact: true });
    qc.setQueryData<Room>(queryKey, (room) =>
      room && { ...room, looks: room.looks.filter((look) => look.token !== removed) },
    );
  };
  return { owner, query, update, dropLook };
}
export type ClosetState = ReturnType<typeof useCloset>;
function Quiz({ room, closet }: { room: Room; closet: ClosetState }) {
  const [p, set] = useState<Pref>({ ...empty, ...room.preferences });
  const [stylist, allow] = useState(room.stylist);
  const [follow, remind] = useState(room.follow);
  const [saved, say] = useState(false);
  return (
    <details className="gr-quiz">
      <summary>
        Find my style{" "}
        <span>{Object.values(room.preferences).some(Boolean) ? "Edit preferences" : "Optional"}</span>
      </summary>
      <form
        onChange={() => say(false)}
        onSubmit={(e) => {
          e.preventDefault();
          closet.update.mutate(
            { action: "save", preferences: p, stylist, follow: room.followAvailable && follow },
            { onSuccess: () => say(true) },
          );
        }}
      >
        <div className="gr-grid">
          {(Object.keys(filters) as (keyof typeof filters)[]).map((k) => (
            <label key={k}>
              {k === "shape" ? "Silhouette" : k}
              <select value={p[k]} onChange={(e) => set({ ...p, [k]: e.target.value })}>
                <option value="">Surprise me</option>
                {filters[k].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          ))}
          <label>
            Budget in USD
            <input
              type="number"
              min={0}
              max={1000000}
              value={p.budget || ""}
              placeholder="Any price"
              onChange={(e) => set({ ...p, budget: Number(e.target.value) })}
            />
          </label>
        </div>
        <label className="gr-check">
          <input type="checkbox" checked={stylist} onChange={(e) => allow(e.target.checked)} />
          Share my email, preferences, try-on count, favorites and votes with my stylist for recommendations.
          My photos stay private.
        </label>
        {room.followAvailable && (
          <label className="gr-check">
            <input type="checkbox" checked={follow} onChange={(e) => remind(e.target.checked)} />
            Email me one fitting reminder. I’ll confirm by email after my first look.
          </label>
        )}
        <button disabled={closet.update.isPending} className="gr-button">
          Personalize my collection
        </button>
        {saved && (
          <p role="status">Saved. Your closest matches appear first. Change your choices here any time.</p>
        )}
      </form>
    </details>
  );
}
function calendarFile(iso: string, minutes: number, id: number, address: string) {
  const date = (ms: number) =>
    new Date(ms)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d+Z/, "Z");
  const start = Date.parse(iso);
  const venue = address.replace(/[\r\n]/g, " ").replace(/([,;\\])/g, "\\$1");
  const fields = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Glimpse//Bridal fitting//EN",
    "BEGIN:VEVENT",
    "UID:fitting-" + id + "@glimpsebridal.com",
    "DTSTAMP:" + date(Date.now()),
    "DTSTART:" + date(start),
    "DTEND:" + date(start + 60000 * minutes),
    "SUMMARY:Bridal fitting",
    "LOCATION:" + venue,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ];
  const url = URL.createObjectURL(new Blob([fields.join("\r\n")], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "bridal-fitting.ics";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function Booking({ closet, room, looks }: { closet: ClosetState; room: Room; looks: Look[] }) {
  const mine = room.slots.find((s) => s.mine);
  const [choice, set] = useState("");
  const [notice, say] = useState("");
  if (mine)
    return (
      <div className="gr-panel">
        <h2>Fitting booked</h2>
        <p>
          {time(mine.starts)} · {mine.minutes} min
        </p>
        <p>{room.shopAddress}</p>
        <button
          className="gr-button"
          onClick={() => calendarFile(mine.starts, mine.minutes, mine.id, room.shopAddress)}
        >
          Add to calendar
        </button>{" "}
        <button
          className="gr-link"
          disabled={closet.update.isPending}
          onClick={() => {
            if (confirm("Release your reserved fitting time?"))
              closet.update.mutate(
                { action: "cancel", slot: mine.id },
                {
                  onSuccess: () => {
                    set("");
                    say("Your time was released. Contact your stylist to close the request.");
                  },
                },
              );
          }}
        >
          Cancel reservation
        </button>
      </div>
    );
  if (looks.length && !room.slots.length)
    return (
      <details className="gr-quiz">
        <summary>Request a fitting</summary>
        <p>Choose a gown. Your stylist will receive your email and gown choice to arrange a visit.</p>
        <div className="gr-row">
          {looks.map((l) => (
            <button
              className="gr-button"
              key={l.id}
              disabled={closet.update.isPending || l.requested}
              onClick={() => closet.update.mutate({ action: "request", session: l.id })}
            >
              {l.requested ? "Requested · " : "Request · "}
              {l.style}
            </button>
          ))}
        </div>
      </details>
    );
  if (!looks.length) return notice ? <p role="status">{notice}</p> : null;
  return (
    <details id="booking" className="gr-quiz" open={location.hash === "#booking" || undefined}>
      <summary>
        Book a fitting <span>{room.slots.length} available</span>
      </summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          closet.update.mutate({
            action: "book",
            session: Number(data.get("gown")),
            name: data.get("name"),
            slot: Number(choice),
          });
        }}
      >
        <p>{room.shopAddress}</p>
        <p>Times are local to your device. Your stylist receives your name, email and gown choice.</p>
        <div className="gr-grid">
          <label>
            Your name
            <input required maxLength={100} name="name" autoComplete="name" />
          </label>
          <label>
            Gown to prepare
            <select name="gown">
              {looks.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.style}
                </option>
              ))}
            </select>
          </label>
          <label>
            Choose a time
            <select required value={choice} onChange={(e) => set(e.target.value)}>
              <option value="">Select a time</option>
              {room.slots.map((s) => (
                <option key={s.id} value={s.id}>
                  {time(s.starts)} · {s.minutes} min
                </option>
              ))}
            </select>
          </label>
        </div>
        <button className="gr-button" disabled={closet.update.isPending}>
          Confirm appointment
        </button>
      </form>
    </details>
  );
}
export function Closet({ closet, token, onDeleted }: { closet: ClosetState; token: string; onDeleted: () => void }) {
  const room = closet.query.data;
  const [view, set] = useState<"all" | "saved" | "compare">("all");
  const [picked, select] = useState<number[]>([]);
  const [notice, say] = useState("");
  const remove = useForgetTryonLook({ request: { headers: { "X-Glimpse-Room": closet.owner } } });
  if (!room)
    return (
      <div className="gr">
        {closet.query.error ? (
          <button onClick={() => void closet.query.refetch()}>Retry opening your fitting room</button>
        ) : (
          <p>Opening your fitting room…</p>
        )}
      </div>
    );
  const looks = room.looks.filter((l) => l.status === "ready" && l.image);
  const favorites = looks.filter((l) => l.position !== null).map((l) => l.id);
  const rank = (sessions: number[]) => closet.update.mutate({ action: "rank", sessions });
  const close = () => {
    if (
      confirm(
        "Remove access to this room on this device? Delete any unwanted photos first. This cannot be undone.",
      )
    ) {
      clearKey(token);
      location.reload();
    }
  };
  const link = room.poll ? location.origin + "/vote#" + room.poll : null;
  const compared = looks.filter((l) => picked.includes(l.id));
  return (
    <div className="gr gr-room">
      <Quiz room={room} closet={closet} />
      {room.looks.length > 0 && (
        <div className="gr-between">
          <h2>My dressing room</h2>
          <button className="gr-link" onClick={close}>
            Leave this room
          </button>
        </div>
      )}
      {looks.length > 0 && (
        <>
          <p>Saved in this browser. Choose two looks to compare.</p>
          <div className="gr-tabs">
            {(["all", "saved", "compare"] as const).map((v) => (
              <button
                key={v}
                aria-pressed={v === view}
                disabled={v === "compare" && compared.length !== 2}
                onClick={() => set(v)}
              >
                {v === "all"
                  ? "All looks"
                  : v === "saved"
                    ? "Favorites · " + favorites.length
                    : "Compare · " + compared.length + "/2"}
              </button>
            ))}
          </div>
          <div className={"gr-looks " + (view === "compare" ? "gr-compare" : "")}>
            {(view === "compare" ? compared : looks.filter((l) => view === "all" || l.position !== null)).map(
              (l) => (
                <article key={l.id}>
                  <img
                    alt={l.style + " on you"}
                    src={"/api/storage" + l.image + "?shareToken=" + encodeURIComponent(l.token)}
                  />
                  <div className="gr-between">
                    <b>
                      {l.position !== null ? favorites.indexOf(l.id) + 1 + ". " : ""}
                      {l.style}
                    </b>
                    <button
                      aria-label={"Favorite " + l.style}
                      aria-pressed={l.position !== null}
                      disabled={closet.update.isPending}
                      onClick={() =>
                        rank(l.position !== null ? favorites.filter((x) => x !== l.id) : [...favorites, l.id])
                      }
                    >
                      <Heart size={21} fill={l.position !== null ? "currentColor" : "none"} />
                    </button>
                  </div>
                  {view !== "compare" && (
                    <label className="gr-check">
                      <input
                        type="checkbox"
                        checked={picked.includes(l.id)}
                        onChange={() =>
                          select(
                            picked.includes(l.id)
                              ? picked.filter((x) => x !== l.id)
                              : [...compared.map((x) => x.id).slice(-1), l.id],
                          )
                        }
                      />
                      Compare
                    </label>
                  )}
                  <div className="gr-row">
                    {favorites.indexOf(l.id) > 0 && (
                      <button
                        className="gr-link"
                        disabled={closet.update.isPending}
                        onClick={() => rank([l.id, ...favorites.filter((x) => x !== l.id)])}
                      >
                        <ArrowUp size={14} />
                        Rank first
                      </button>
                    )}
                    {l.votes > 0 && <span>{l.votes} ♥</span>}
                    <button
                      aria-label={"Delete " + l.style}
                      disabled={remove.isPending}
                      onClick={() => {
                        if (confirm("Delete this try-on and uploaded photo? This cannot be undone."))
                          remove.mutate(
                            { shareToken: l.token },
                            {
                              onSuccess: () => {
                                closet.dropLook(l.token);
                                select((ids) => ids.filter((id) => id !== l.id));
                                onDeleted();
                                void closet.query.refetch();
                                set("all");
                              },
                            },
                          );
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </article>
              ),
            )}
          </div>
          {view === "saved" && !favorites.length && <p>Tap a heart on a look to save it.</p>}
          {favorites.length > 0 && (
            <div className="gr-share">
              <p>
                Anyone with the voting link can see the favorites you share. Updating the link replaces the
                old one.
              </p>
              <button
                className="gr-button"
                disabled={closet.update.isPending}
                onClick={() => {
                  say("");
                  closet.update.mutate({ action: "share", enabled: true });
                }}
              >
                {link ? "Update voting link" : "Invite friends to vote"}
              </button>
            </div>
          )}
          {link && (
            <div className="gr-row">
              <button
                className="gr-link"
                onClick={async () => {
                  await copy(link);
                  say("Voting link copied");
                }}
              >
                Copy voting link
              </button>
              <button
                className="gr-link"
                disabled={closet.update.isPending}
                onClick={() => {
                  say("");
                  closet.update.mutate({ action: "share", enabled: false });
                }}
              >
                Stop sharing
              </button>
              <p role="status">{notice}</p>
            </div>
          )}
        </>
      )}
      <Booking closet={closet} room={room} looks={looks} />
      {closet.update.error && <p role="alert">{closet.update.error.message}</p>}
      {remove.error && <p role="alert">We could not delete that look. Try again.</p>}
    </div>
  );
}
