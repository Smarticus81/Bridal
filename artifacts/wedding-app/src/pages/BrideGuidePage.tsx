import { useEffect, useRef } from "react";
import { useCopyMessage } from "@/hooks/use-copy-message";
import { Play, Copy, Download } from "lucide-react";
import { StudioMasthead } from "@/components/layout/StudioPage";
import "./bride-guides.css";

import { GuideChapters, guideAsset, lessons, timestamp } from "./GuideChapters";

const brideLessons = [
  {
    id: "first-try-on",
    intro: "Open the private link your stylist sent you. No account needed.",
  },
  {
    id: "next-dress",
    intro:
      "Start with a finished preview. Try another style, share a look or contact your stylist.",
  },
] as const;

function BrideLesson({ id, intro }: (typeof brideLessons)[number]) {
  const player = useRef<HTMLVideoElement>(null);
  const { title, duration } = lessons[id];
  return (
    <section id={id} aria-labelledby={id + "-title"}>
      <h2 id={id + "-title"}>{title}</h2>
      <p>
        {timestamp(Math.round(duration))} · {intro}
      </p>
      <video
        ref={player}
        controls
        playsInline
        preload="none"
        poster={guideAsset(id, "webp")}
        aria-label={title}
        src={guideAsset(id, "mp4")}
        onPlay={(event) => {
          for (const other of document.querySelectorAll<HTMLVideoElement>(
            ".bride-lessons video",
          ))
            if (other !== event.currentTarget) other.pause();
        }}
      >
        <track
          kind="captions"
          srcLang="en"
          label="English"
          src={guideAsset(id, "en.vtt")}
        />
      </video>
      <GuideChapters id={id} player={player} />
      <a href={guideAsset(id, "mp4")}>
        <Play size={13} /> Open video on its own
      </a>
    </section>
  );
}

export default function BrideGuidePage() {
  const copyMessage = useCopyMessage();
  useEffect(() => {
    const previous = document.title;
    document.title = "Your virtual fitting guide | Glimpse";
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    return () => {
      document.title = previous;
    };
  }, []);
  return (
    <div className="bride-guides">
      <StudioMasthead section="Bride guides" />
      <main>
        <header className="bride-guide-intro">
          <p className="studio-label">From your bridal boutique</p>
          <h1>Your virtual fitting guide</h1>
          <p>
            Glimpse is a virtual try-on service. See your shop’s gowns on your
            own photo before you visit.
          </p>
          <button
            className="bride-copy"
            type="button"
            onClick={() =>
              copyMessage(new URL("/bride-guide", window.location.origin).href)
            }
          >
            <Copy size={15} /> Copy guide link
          </button>
          <a className="bride-copy bride-pdf" href="/glimpse/bride-guide.pdf?edition=atelier-06" download="Glimpse-Bridal-Fitting-Guide.pdf">
            <Download size={15} /> One-page guide (PDF)
          </a>
        </header>
        <div className="bride-lessons">
          {brideLessons.map((lesson) => (
            <BrideLesson key={lesson.id} {...lesson} />
          ))}
        </div>
      </main>
    </div>
  );
}
