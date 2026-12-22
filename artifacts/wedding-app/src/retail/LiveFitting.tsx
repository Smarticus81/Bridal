import { useEffect, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import "./live-fitting.css";

const modelPhoto = "/glimpse/demo-model.jpg";

export function SamplePhoto({ selected, onUse }: { selected: boolean; onUse: (file: File) => void }) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <>
      <button
        type="button"
        className="live-model"
        disabled={selected || pending}
        onClick={async () => {
          setFailed(false);
          setPending(true);
          try {
            const res = await fetch(modelPhoto);
            if (!res.ok || !res.headers.get("Content-Type")?.startsWith("image/jpeg")) throw new Error();
            onUse(new File([await res.blob()], "Maya.jpg", { type: "image/jpeg" }));
          } catch {
            setFailed(true);
          } finally {
            setPending(false);
          }
        }}
      >
        <img src={modelPhoto} alt="" />
        <span>
          <strong>{selected ? "Maya selected" : pending ? "Loading photo…" : "Use Maya’s photo"}</strong>
          A sample model for this live fitting.
        </span>
        {selected ? <Check size={20} /> : <ArrowRight size={20} />}
      </button>
      {failed && <p role="alert">The sample couldn’t load. Retry or upload a photo.</p>}
    </>
  );
}

type RevealProps = {
  file: File;
  gown: string;
  front: string;
  preview?: string;
  disclaimer: string;
  onExit: () => void;
  onNext: () => void;
};

// Present the two inputs while the normal fitting job runs. The output comes
// exclusively from the accepted asset for this job, never a sample result.
export function LiveFitting({ file, gown, front, preview, disclaimer, onExit, onNext }: RevealProps) {
  const [photo, setPhoto] = useState("");
  const [loaded, setLoaded] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [show, setShow] = useState(false);
  const [started] = useState(Date.now);
  const [elapsed, setElapsed] = useState(0);
  const ready = !!preview && loaded === preview;
  const revealed = ready && show;
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setPhoto(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  useEffect(() => {
    if (preview) return;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [preview, started]);

  return (
    <section className="live-fitting" aria-label="Live fitting">
      <header>
        <img alt="Glimpse Bridal" src="/glimpse/signature-champagne.svg" />
        <button type="button" onClick={onExit}>{preview ? "Fitting options" : "View fitting status"} →</button>
      </header>
      <div className="live-stage">
        <figure>
          {photo && <img src={photo} alt="Original full-length photo" />}
          <figcaption>Original photo</figcaption>
        </figure>
        <figure>
          <img src={front} alt={gown + " on the rack"} aria-hidden={revealed} />
          {preview && (
            <img
              key={attempt}
              className={revealed ? "live-result is-visible" : "live-result"}
              alt={gown + " virtual try-on"}
              aria-hidden={!revealed}
              src={preview}
              onLoad={() => setLoaded(preview)}
              onError={() => setFailed(true)}
            />
          )}
          <figcaption>{gown}{revealed ? " · Virtual try-on" : " · On the rack"}</figcaption>
        </figure>
      </div>
      <footer>
        <div className="live-caption">
          <span className="live-label">Live fitting</span>
          <h2 role="status">{revealed ? gown : ready ? "Your look is ready." : failed ?
            "Your look is saved." : preview ? "Loading your look…" : "Creating your look…"}</h2>
        </div>
        {ready ? (
          <button className="live-reveal" type="button" onClick={revealed ? onNext : () => setShow(true)}>
            {revealed ? "Try another dress" : "Reveal " + gown} <ArrowRight size={21} />
          </button>
        ) : failed ? (
          <button className="live-reveal" type="button" onClick={() => {
            setFailed(false);
            setAttempt(attempt + 1);
          }}>Reload image</button>
        ) : (
          <span className="live-time">
            <span aria-hidden="true" />
            {preview ? "Finishing" : Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0")}
          </span>
        )}
        <p>{disclaimer}</p>
      </footer>
    </section>
  );
}
