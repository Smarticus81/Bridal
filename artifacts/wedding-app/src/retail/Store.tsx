import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { copy, time, useCommand, type Overview, type Shop } from "./data";
function Config({ s, d }: { s: Shop; d: Overview }) {
  const save = useCommand();
  const [book, setBook] = useState(s.book || "");
  const [follow, setFollow] = useState(s.follow);
  const [copied, setCopied] = useState("");
  const live = s.book && d.books.find((b) => b.id === s.book && b.active);
  const url = location.origin + "/boutique/" + s.slug;
  const links = [
    ["Website", url + "?via=website"],
    ["Instagram & social", url + "?via=social"],
    [
      "Website button",
      '<a href="' + url + '?via=website" target="_blank" rel="noopener">Try on our gowns</a>',
    ],
  ];
  return (
    <>
      <form
        className="gr-panel"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          save.mutate({
            action: "store",
            shop: s.id,
            book: book ? Number(book) : null,
            address: f.get("address"),
            follow,
            delay: Number(f.get("delay")),
          });
        }}
      >
        <h2>Online collection</h2>
        <p>
          Choose which gowns visitors can try. Publish an{" "}
          <a className="gr-link" href={"/lookbooks?open=1&shop=" + s.id}>
            open catalog
          </a>{" "}
          to use your permanent shop address.
        </p>
        <label>
          Collection
          <select value={book} onChange={(e) => setBook(e.target.value)}>
            <option value="">Keep storefront closed</option>
            {d.books
              .filter((b) => b.shop === s.id && b.purpose === "open_catalog" && b.active)
              .map((b) => (
                <option value={b.id} key={b.id}>
                  Collection {b.id} · expires {new Date(b.expires).toLocaleDateString()}
                </option>
              ))}
          </select>
        </label>
        <label>
          Fitting address
          <input
            name="address"
            maxLength={250}
            placeholder="Address shown when booking"
            defaultValue={s.address}
          />
        </label>
        <h2>Follow-up</h2>
        <label className="gr-check">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          Offer an email reminder after try-on
        </label>
        <label>
          Hours after confirmation
          <input type="number" name="delay" min="1" max="168" defaultValue={s.delay} required />
        </label>
        <p>
          One reminder per room, only after the bride opts in and confirms by email. Fitting requests and
          expired collections stop the reminder.
        </p>
        {!d.emailEnabled && (
          <p className="gr-warning">Delivery paused until the email provider is connected.</p>
        )}
        {d.messages.map((m) => (
          <p key={m.purpose}>
            {m.purpose === "confirm" ? "Confirmation emails" : "Reminders"} · {m.sent} accepted · {m.failed}{" "}
            failed across locations
          </p>
        ))}
        <button disabled={save.isPending} className="gr-button">
          Save storefront
        </button>
        {save.error && <p role="alert">{save.error.message}</p>}
        {save.isSuccess && <p role="status">Shop settings saved.</p>}
      </form>
      {s.book && !live && (
        <p className="gr-warning">
          This collection expired or was revoked. Choose a new open catalog to reopen your storefront.
        </p>
      )}
      {live && (
        <section className="gr-panel">
          <h2>Bring brides in</h2>
          <p>
            Live until {new Date(live.expires).toLocaleDateString()}. Reuse this address when you change
            collections.
          </p>
          <div className="gr-qr">
            <QRCodeSVG value={url + "?via=qr"} size={165} marginSize={4} title="Try on our collection" />
            <div>
              <a href={url} target="_blank" rel="noreferrer" className="gr-link">
                View storefront →
              </a>
              {links.map(([title, value]) => (
                <div key={title}>
                  <button
                    className="gr-link"
                    onClick={async () => {
                      await copy(value!);
                      setCopied(title!);
                    }}
                  >
                    {copied === title ? "Copied" : "Copy " + title}
                  </button>
                </div>
              ))}
              <button
                className="gr-link"
                onClick={() => {
                  const el = document.querySelector(".gr-qr svg");
                  if (!el) return;
                  const a = document.createElement("a");
                  a.download = "try-on.svg";
                  a.href = URL.createObjectURL(
                    new Blob([new XMLSerializer().serializeToString(el)], { type: "image/svg+xml" }),
                  );
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                }}
              >
                Download QR for print
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
function Calendar({ s, d }: { s: Shop; d: Overview }) {
  const act = useCommand();
  const items = d.slots.filter((x) => x.shop === s.id);
  return (
    <>
      <form
        className="gr-panel"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          act.mutate({
            action: "slot",
            shop: s.id,
            starts: new Date(String(f.get("starts"))).toISOString(),
            minutes: Number(f.get("minutes")),
            count: Number(f.get("count")),
            fittingRoom: Number(f.get("fittingRoom")),
          });
        }}
      >
        <h2>Open fitting times</h2>
        <p>
          Use a separate room for each simultaneous fitting. Times entered in{" "}
          {Intl.DateTimeFormat().resolvedOptions().timeZone} and shown in each visitor’s time zone.
        </p>
        <div className="gr-grid">
          <label>
            First appointment
            <input type="datetime-local" name="starts" required />
          </label>
          <label>
            Minutes per fitting
            <input type="number" name="minutes" min="15" max="240" required defaultValue="60" />
          </label>
          <label>
            Fitting room
            <input name="fittingRoom" type="number" min="1" max="32" defaultValue="1" required />
          </label>
          <label>
            Consecutive fittings
            <input name="count" type="number" min="1" max="12" defaultValue="1" required />
          </label>
        </div>
        <button className="gr-button" disabled={act.isPending}>
          Publish availability
        </button>
      </form>
      {act.error && <p role="alert">{act.error.message}</p>}
      <h2>Upcoming · {items.length}</h2>
      {!items.length && <p>Until you publish times, brides can still request a fitting.</p>}
      {items.map((i) => (
        <div key={i.id} className="gr-between gr-line">
          <div>
            <b>{time(i.starts)}</b>
            <small>
              Room {i.fittingRoom} · {i.minutes} min · {i.email || "Available"} {i.gown}
            </small>
          </div>
          <button
            className="gr-link"
            disabled={act.isPending}
            onClick={() => {
              if (
                confirm(
                  i.lead
                    ? "Cancel this booking and reopen the time? Contact the bride directly before continuing."
                    : "Remove this available time?",
                )
              )
                act.mutate({ action: i.lead ? "release" : "removeSlot", slot: i.id });
            }}
          >
            {i.lead ? "Cancel booking" : "Remove time"}
          </button>
        </div>
      ))}
    </>
  );
}
function Usage({ d }: { d: Overview }) {
  const act = useCommand();
  const u = d.usage[0];
  if (u.plan === "admin") return <section className="gr-panel"><h2>Admin shop · Unlimited try-ons</h2></section>;
  return (
    <form
      className="gr-panel"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        act.mutate({ action: "usage", threshold: Number(f.get("threshold")), continuity: f.has("carry") });
      }}
    >
      <h2>Shop usage · {u.balance} credits</h2>
      <label>
        Warn me on the sales overview at
        <input type="number" min={1} max={500} name="threshold" required defaultValue={u.threshold} />
      </label>
      <label className="gr-check">
        <input type="checkbox" defaultChecked={u.continuity} name="carry" />
        Keep try-ons open during my paid subscription
      </label>
      <p>
        Extra previews take your balance below zero. Future credits cover that balance first. No automatic
        charges. Trials require available credits.
      </p>
      <div className="gr-row">
        <button className="gr-button" disabled={act.isPending}>
          Save usage settings
        </button>
        <a href="/dashboard" className="gr-link">
          Manage plan →
        </a>
      </div>
      {act.error && <p role="alert">{act.error.message}</p>}
      {act.isSuccess && <p role="status">Usage settings saved.</p>}
    </form>
  );
}
export default function Store({ d, calendar }: { d: Overview; calendar: boolean }) {
  const [shop, set] = useState(0);
  const s = d.stores.find((v) => v.id === shop) || d.stores[0];
  if (!s)
    return (
      <a className="gr-link" href="/create-venue">
        Add your first location
      </a>
    );
  return (
    <>
      <label>
        Location
        <select value={s.id} onChange={(e) => set(Number(e.target.value))}>
          {d.stores.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      {calendar ? (
        <Calendar key={s.id} s={s} d={d} />
      ) : (
        <>
          <Config key={s.id} s={s} d={d} />
          <Usage d={d} />
        </>
      )}
    </>
  );
}
