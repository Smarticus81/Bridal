import { type RefObject } from "react";
import lessons from "./lessons.json";
import "./guide-chapters.css";

export { lessons };
export type Lesson = keyof typeof lessons;

export function guideAsset(id: Lesson, extension: string) {
  return `/glimpse/${id}.${extension}?edition=glimpse-retail-2`;
}

export function timestamp(at: number) {
  const seconds = Math.floor(at);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function GuideChapters({
  id,
  player,
}: {
  id: Lesson;
  player: RefObject<HTMLVideoElement | null>;
}) {
  const { title, chapters } = lessons[id];
  function playStep(at: number) {
    const video = player.current;
    if (!video) return;
    video.currentTime = at;
    void video.play().catch(() => video.focus());
    video.scrollIntoView({ block: "nearest" });
  }
  return (
    <div className="guide-chapters">
      <div className="guide-controls">
        <select
          aria-label={`Jump to a chapter in ${title}`}
          value=""
          onChange={(event) => {
            if (event.target.value !== "") playStep(Number(event.target.value));
          }}
        >
          <option value="" disabled>
            Jump to a chapter
          </option>
          {chapters.map((chapter) => (
            <option key={chapter.id} value={chapter.at}>
              {timestamp(chapter.at)} · {chapter.title}
            </option>
          ))}
        </select>
        <a
          href={guideAsset(id, "txt")}
          download
          aria-label={`Download script for ${title}`}
        >
          Download script
        </a>
      </div>
      <details>
        <summary>Read the step-by-step instructions</summary>
        {chapters.map((chapter, index) => (
          <div key={chapter.id} className="guide-chapter">
            <h3>
              {index + 1}. {chapter.title}
            </h3>
            <ol>
              {chapter.steps.map(({ at, action, text }) => (
                <li key={at}>
                  <button
                    type="button"
                    onClick={() => playStep(at)}
                    aria-label={`Play from ${timestamp(at)} — ${action}`}
                  >
                    <span>{timestamp(at)}</span>
                    {action}
                  </button>
                  <p>{text}</p>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </details>
    </div>
  );
}
