import { useParams } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useEffect } from "react";
import { call, privateKey } from "./data";
import { StudioMasthead } from "@/components/layout/StudioPage";
function ShopEntry() {
  const { slug } = useParams<{ slug: string }>();
  const q = useQuery({
    queryKey: ["boutique", slug],
    queryFn: () => call<{ token: string }>("store/" + encodeURIComponent(slug)),
    retry: 1,
  });
  useEffect(() => {
    if (q.data) {
      const via = new URLSearchParams(location.search).get("via");
      location.replace(
        "/try/" + encodeURIComponent(q.data.token) + "?via=" + encodeURIComponent(via || "store"),
      );
    }
  }, [q.data]);
  return <p>{q.error?.message || "Opening the collection…"}</p>;
}
function Poll() {
  const poll = location.hash.slice(1);
  const voter = privateKey("votes:" + poll);
  const q = useQuery({
    queryKey: ["vote", poll],
    queryFn: () =>
      call<{ looks: { id: number; style: string; votes: number; voted: boolean }[] }>("ballot", {
        action: "read",
        poll,
        voter,
      }),
    retry: false,
    refetchInterval: 30000,
  });
  const vote = useMutation({
    mutationFn: (cmd: object) => call("ballot", { action: "vote", poll, voter, ...cmd }),
    onSuccess: () => q.refetch(),
  });
  return (
    <>
      <h1>Help choose the gown.</h1>
      <p>Tap a heart for each look you love. Keep these photos between you and the bride.</p>
      {q.error ? (
        <p role="alert">{q.error.message}</p>
      ) : (
        <div className="gr-looks gr-compare">
          {q.data?.looks.map((l) => (
            <article key={l.id}>
              <img alt={l.style} src={"/api/retail/photo/" + poll + "/" + l.id} />
              <h3>{l.style}</h3>
              <button
                className="gr-button"
                aria-pressed={l.voted}
                disabled={vote.isPending}
                onClick={() => vote.mutate({ session: l.id, love: !l.voted })}
              >
                {l.voted ? "♥ Loved" : "♡ Love it"} · {l.votes}
              </button>
            </article>
          ))}
        </div>
      )}
      {vote.error && <p role="alert">{vote.error.message}</p>}
    </>
  );
}
function Preferences() {
  const [key, stop] = location.hash.slice(1).split("?");
  const sub = useMutation({ mutationFn: (action: string) => call("subscription", { action, key }) });
  return (
    <>
      <h1>Fitting reminders</h1>
      {sub.isSuccess ? (
        <p>{sub.variables === "stop" ? "Your reminder is off." : "Your one-time reminder is confirmed."}</p>
      ) : (
        <div className="gr-row">
          {!stop && (
            <button className="gr-button" disabled={sub.isPending} onClick={() => sub.mutate("confirm")}>
              Confirm one reminder
            </button>
          )}
          <button className="gr-link" disabled={sub.isPending} onClick={() => sub.mutate("stop")}>
            Stop reminders
          </button>
        </div>
      )}
      {sub.error && <p role="alert">{sub.error.message}</p>}
    </>
  );
}
export default function Public() {
  return (
    <>
      <StudioMasthead section="Glimpse Bridal" />
      <main className="gr gr-public">
        {location.pathname === "/vote" ? (
          <Poll />
        ) : location.pathname === "/preferences" ? (
          <Preferences />
        ) : (
          <ShopEntry />
        )}
      </main>
    </>
  );
}
