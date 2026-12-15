import { useState } from "react";
import { useCommand, useOverview } from "./data";
export function Invite({ book, link }: { book: number; link: string }) {
  const send = useCommand();
  const { data } = useOverview();
  const channels = [
    data?.emailEnabled && "email",
    data?.smsEnabled && "sms",
    data?.whatsappEnabled && "whatsapp",
  ].filter((v): v is string => !!v);
  const [to, setTo] = useState("");
  const [chosen, setChannel] = useState("");
  const channel = channels.includes(chosen) ? chosen : channels[0] || "email";
  const text = encodeURIComponent(
    "I picked these gowns for you. Try them on here " +
      link +
      "\nPhoto guide " +
      location.origin +
      "/bride-guide",
  );
  return (
    <div className="gr">
      <div className="gr-row">
        <a className="gr-link" href={"mailto:?subject=Your%20virtual%20fitting&body=" + text}>
          Open email →
        </a>
        <a className="gr-link" href={"sms:?body=" + text}>
          Text →
        </a>
        <a rel="noreferrer" target="_blank" className="gr-link" href={"https://wa.me/?text=" + text}>
          WhatsApp →
        </a>
      </div>
      {data?.usage?.[0]?.paid && channels.length > 0 && (
        <details>
          <summary>Send directly from Glimpse</summary>
          <div className="gr-row">
            <select
              aria-label="Delivery"
              value={channel}
              onChange={(e) => {
                setChannel(e.target.value);
                setTo("");
                send.reset();
              }}
            >
              {channels.map((c) => (
                <option key={c} value={c}>
                  {c === "sms" ? "SMS" : c === "email" ? "Email" : "WhatsApp"}
                </option>
              ))}
            </select>
            <input
              aria-label="Recipient"
              placeholder={channel === "email" ? "Bride’s email" : "+1… with country code"}
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                send.reset();
              }}
            />
          </div>
          <p>Send only when the bride has asked for this invitation. Provider fees may apply.</p>
          <button
            type="button"
            className="gr-button"
            disabled={!to.trim() || send.isPending || send.isSuccess}
            onClick={() => {
              if (confirm("Confirm this bride requested an invitation by " + channel + " at " + to + "?"))
                send.mutate({ action: "invite", book, to, channel, permission: true });
            }}
          >
            {send.isSuccess ? "Accepted for delivery" : send.isPending ? "Sending…" : "Send invitation"}
          </button>
          {send.error && <p role="alert">{send.error.message}</p>}
        </details>
      )}
    </div>
  );
}
