import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Menu,
  Play,
  ScanLine,
  X,
} from "lucide-react";
import { AisleworkLogo } from "@/components/brand/AisleworkLogo";
import { shopSignupAvailable } from "@/lib/clerk";
import "./retail.css";

const shopAction = shopSignupAvailable ? "Create shop" : "Request access";

function SalesHeader() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <header
      className="sales-header"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <div className="aw-wrap header-inner">
        <AisleworkLogo />
        <nav
          id="sales-nav"
          aria-label="Product navigation"
          className={open ? "sales-nav open" : "sales-nav"}
          onClick={() => setOpen(false)}
        >
          <a href="#workflow">How it works</a>
          <a href="/demo">Shop demo</a>
          <a href="#pricing">Pricing</a>
          <a href="/bride-guide">Bride guides</a>
          {shopSignupAvailable && (
            <a href="/login" className="mobile-signin">
              Sign in
            </a>
          )}
        </nav>
        <div className="header-actions">
          {shopSignupAvailable && (
            <a className="signin" href="/login">
              Sign in
            </a>
          )}
          <a className="aw-btn dark top-action" href="/create-venue">
            {shopAction} <ArrowUpRight size={17} />
          </a>
          <button
            ref={toggle}
            className="menu-toggle"
            aria-expanded={open}
            aria-controls="sales-nav"
            aria-label={open ? "Close navigation" : "Open navigation"}
            onClick={() => setOpen(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
        </div>
      </div>
    </header>
  );
}

const gowns = [
  { id: "estelle", name: "Estelle", cut: "Off-the-shoulder lace" },
  { id: "celine", name: "Celine", cut: "One-shoulder satin" },
  { id: "iris", name: "Iris", cut: "Floral sweetheart" },
];

function FittingPreview({ onWatch }: { onWatch: () => void }) {
  const [selected, setSelected] = useState(0);
  const gown = gowns[selected];
  const switchGown = (direction: number) =>
    setSelected((current) => (current + direction + gowns.length) % gowns.length);
  return (
    <section className="sales-hero" aria-label="Virtual try-on for bridal shops">
      <div className="hero-examples" aria-hidden="true">
        {gowns.map(({ id }, index) => (
          <img
            key={id}
            alt=""
            className={selected === index ? "is-active" : ""}
            src={`/aislework/${id}.webp`}
            fetchPriority={index === 0 ? "high" : "low"}
          />
        ))}
      </div>
      <div className="aw-wrap hero-layout">
        <div className="hero-pitch">
          <p className="fine-label hero-label">Virtual try-on for bridal shops</p>
          <h1>
            Book more
            <br />
            bridal fittings.
          </h1>
          <p className="hero-summary">
            Let brides try on your gowns from home and request a fitting with your team.
          </p>
          <div className="hero-actions">
            <a className="aw-btn light" href="/demo">
              Try the shop demo <ArrowRight size={19} />
            </a>
            <button className="tour-button" onClick={onWatch} aria-label="Watch walkthrough">
              <span>
                <Play size={13} fill="currentColor" />
              </span>
              Watch tour <small>1:38</small>
            </button>
          </div>
        </div>
        <div className="gown-picker" role="group" aria-label="Switch the gown on the sample bride">
          <div className="picker-heading">
            <span>Switch gowns</span>
            <div>
              <button aria-label="Previous gown" onClick={() => switchGown(-1)}>
                <ChevronLeft size={17} />
              </button>
              <button aria-label="Next gown" onClick={() => switchGown(1)}>
                <ChevronRight size={17} />
              </button>
            </div>
          </div>
          <div className="gown-options">
            {gowns.map(({ id, name, cut }, index) => (
              <button
                key={id}
                aria-label={`Preview ${name}, ${cut}`}
                title={name + " · " + cut}
                aria-pressed={selected === index}
                onClick={() => setSelected(index)}
              >
                <span style={{ backgroundPosition: `${index * 50}% center` }} />
                {selected === index && (
                  <i>
                    <Check size={12} strokeWidth={2.4} />
                  </i>
                )}
              </button>
            ))}
          </div>
          <span className="sr-only" aria-live="polite">
            {gown.name}, {gown.cut}, on the sample bride
          </span>
        </div>
      </div>
    </section>
  );
}

const walkthroughSteps = [
  {
    at: 5.458,
    title: "Choose gowns",
    detail:
      "Click a gown to add it to Maya’s shortlist. Choose Build lookbook when the selection is ready.",
  },
  {
    at: 20.208,
    title: "Set the expiry and share",
    detail:
      "Choose how many days the link stays open. Brides can keep trying gowns throughout the invitation. In the shop workspace, choose Send lookbook, then choose Copy invitation and bride videos. Paste the message into your email or text to the bride.",
  },
  {
    at: 50.083,
    title: "Preview a gown",
    detail:
      "Choose Open bride’s view in the demo. On a live link, the bride selects a style, adds a full-length photo and email, gives permission, and chooses See it on you. The demo provides an example photo and try-on.",
  },
  {
    at: 79.333,
    title: "Follow up on a fitting",
    detail:
      "The bride chooses Request a fitting. Open Fitting requests in your shop and use her email address to arrange an appointment.",
  },
];

function Walkthrough({ start, onClose }: { start: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  function playStep(seconds: number) {
    const video = player.current;
    if (!video) return;
    video.currentTime = seconds;
    void video.play().catch(() => video.focus());
    video.scrollIntoView({ block: "nearest" });
  }
  useEffect(() => {
    dialog.current?.showModal();
    if (start && player.current) player.current.currentTime = start;
  }, [start]);
  return (
    <dialog
      ref={dialog}
      className="film-dialog"
      aria-label="Product walkthrough"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div className="film-inner">
        <header>
          <span>Narrated walkthrough · 1:38</span>
          <button aria-label="Close walkthrough" autoFocus onClick={() => dialog.current?.close()}>
            <X size={21} />
          </button>
        </header>
        <video
          ref={player}
          autoPlay
          controls
          playsInline
          preload="metadata"
          aria-label="An Aislework sample shop creates a lookbook and receives a fitting request"
          src="/aislework/shop-walkthrough.mp4?edition=shop-2"
        >
          <track
            kind="captions"
            src="/aislework/shop-walkthrough.en.vtt?edition=shop-2"
            srcLang="en"
            label="English"
          />
        </video>
        <details className="film-guide">
          <summary>Step-by-step instructions</summary>
          <ol>
            {walkthroughSteps.map(({ at, title, detail }) => (
              <li key={at}>
                <button
                  type="button"
                  aria-label={`Play from ${title.toLowerCase()}`}
                  onClick={() => playStep(at)}
                >
                  <span>
                    {Math.floor(at / 60)}:{String(Math.floor(at % 60)).padStart(2, "0")}
                  </span>
                  {title}
                </button>
                <p>{detail}</p>
              </li>
            ))}
          </ol>
        </details>
        <a href="/demo">
          Try this workflow yourself <ArrowRight size={16} />
        </a>
      </div>
    </dialog>
  );
}

const workflow = [
  {
    icon: BookOpen,
    title: "Private lookbooks",
    detail: "Send a private link to gowns you handpick for her.",
    chapter: 0,
  },
  {
    icon: ScanLine,
    title: "Virtual try-ons",
    detail: "Brides see your gowns on their own photos.",
    chapter: 2,
  },
  {
    icon: CalendarCheck,
    title: "Fitting requests",
    detail: "See her chosen gown and email her to book.",
    chapter: 3,
  },
];

const plans = [
  { key: "starter", name: "Starter", credits: 25, amount: 149 },
  { key: "growth", name: "Growth", credits: 100, amount: 399 },
];

function Pricing() {
  return (
    <section className="aw-wrap shop-plans" id="pricing" aria-label="Pricing">
      <div className="plan-intro">
        <p className="fine-label">Monthly plans</p>
        <h2>Choose your plan.</h2>
        <p>Private lookbooks, virtual try-ons and fitting requests come with both plans.</p>
      </div>
      <div className="plan-choices">
        {plans.map(({ key, name, credits, amount }) => (
          <a href={`/create-venue?plan=${key}`} className="plan-link" key={key}>
            <div>
              <h3>{name}</h3>
              <p>{credits} virtual try-ons</p>
            </div>
            <div>
              <strong>${amount}</strong>
              <span> / month</span>
            </div>
            <ArrowUpRight size={23} />
          </a>
        ))}
        <p>10 extra try-ons for $49 · USD</p>
      </div>
    </section>
  );
}

export default function VenueLandingPage() {
  const [chapter, setChapter] = useState<number | null>(null);
  return (
    <div className="sales-site">
      <SalesHeader />
      <main>
        <FittingPreview onWatch={() => setChapter(0)} />
        <section id="workflow" className="workflow-section" aria-label="How it works">
          <div className="aw-wrap workflow-list">
            {workflow.map(({ icon: Icon, title, detail, chapter }) => (
              <button
                key={title}
                onClick={() => setChapter(walkthroughSteps[chapter].at)}
                aria-label={"Watch " + title.toLowerCase()}
              >
                <Icon size={32} strokeWidth={1.25} />
                <span>
                  <strong>{title}</strong>
                  <span>{detail}</span>
                </span>
                <ArrowUpRight className="feature-arrow" size={16} />
              </button>
            ))}
          </div>
        </section>
        <section className="aw-wrap shop-invite">
          <img
            loading="lazy"
            src="/aislework/shop-floor.webp"
            alt="A stylist with a bride in a bridal boutique"
          />
          <div>
            <p className="fine-label">Interactive demo</p>
            <h2>From shortlist to fitting.</h2>
            <p>Pick gowns for Maya, preview her lookbook, and see her request arrive in your inbox.</p>
            <a className="aw-btn dark" href="/demo">
              Open sample shop <ArrowRight size={18} />
            </a>
          </div>
        </section>
        <Pricing />
        <section className="start-shop">
          <div className="aw-wrap">
            <h2>Bring virtual try-on to your shop.</h2>
            <a href="/create-venue" className="aw-btn light">
              {shopAction} <ArrowRight size={18} />
            </a>
          </div>
        </section>
      </main>
      <footer className="sales-footer aw-wrap">
        <AisleworkLogo />
        <nav aria-label="Footer">
          {shopSignupAvailable && <a href="/login">Shop sign-in</a>}
          <a href="/bride-guide">Bride guides</a>
          <a href="/demo">Shop demo</a>
          <a href="/create-venue">{shopAction}</a>
        </nav>
      </footer>
      {chapter !== null && <Walkthrough start={chapter} onClose={() => setChapter(null)} />}
    </div>
  );
}
