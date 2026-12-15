import { useState } from "react";
import { ArrowRight, Heart, CalendarCheck2, ChartNoAxesCombined } from "lucide-react";

const moments = [
  {
    name: "Shortlist",
    icon: Heart,
    kicker: "Maya’s dressing room",
    heading: "Know what to pull.",
    description: "With Maya’s permission, see her top picks and the gowns her friends love.",
    image: "maya-faye",
    label: "Faye",
    detail: "First choice · 4 votes",
    next: "Book the fitting",
  },
  {
    name: "Fitting",
    icon: CalendarCheck2,
    kicker: "Appointment calendar",
    heading: "Have her gown ready.",
    description: "Maya picks an available time. Her stylist sees the exact sample to prepare.",
    image: "faye",
    label: "Saturday · 11 AM",
    detail: "Faye · JB-028 · 60 minutes",
    next: "Record the sale",
  },
  {
    name: "Sale",
    icon: ChartNoAxesCombined,
    kicker: "Sales overview",
    heading: "See what sells.",
    description: "Record the sale against her fitting. See which styles earn a place on your rack.",
    image: "shop-floor",
    label: "$2,450",
    detail: "Faye · Sale recorded",
    next: "Replay Maya’s visit",
  },
];
export function SalesTour() {
  const [step, go] = useState(0);
  const current = moments[step]!;
  return (
    <section className="gr-tour" aria-label="Example bridal sales workflow">
      <div className="aw-wrap gr-tour-layout">
        <div>
          <span className="fine-label">Inside the shop · Interactive example</span>
          <div className="gr-tour-controls">
            {moments.map(({ name, icon: Icon }, i) => (
              <button key={name} onClick={() => go(i)} aria-pressed={step === i}>
                <Icon size={17} />
                {name}
              </button>
            ))}
          </div>
          <div aria-live="polite">
            <h2>{current.heading}</h2>
            <p>{current.description}</p>
          </div>
          <button className="gr-tour-next" onClick={() => go((step + 1) % 3)}>
            {current.next} <ArrowRight size={19} />
          </button>
        </div>
        <div className="gr-tour-photo">
          <img key={current.image} loading="lazy" src={"/glimpse/" + current.image + ".webp"} alt="" />
          <div>
            <span className="fine-label">{current.kicker}</span>
            <strong>{current.label}</strong>
            <span>{current.detail}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
