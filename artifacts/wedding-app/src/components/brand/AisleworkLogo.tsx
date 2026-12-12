import { Link } from "wouter";

export function AisleworkLogo({
  variant = "full",
  className = "",
  href = "/",
}: {
  variant?: "full" | "mark";
  className?: string;
  href?: string;
}) {
  const mark = (
    <span className={`aw-logo ${className}`}>
      <svg viewBox="0 0 54 44" fill="none" stroke="currentColor" aria-hidden="true">
        <path strokeWidth="2.1" d="M2 38C15 38 20 4 27 4s10 34 25 34M10 39C20 39 23 4 30 4s11 34 20 34" />
        <path strokeWidth="1.8" d="M5 33C5 19 47 18 47 31c0 12-28 5-28-10C19 12 24 6 27 4" />
      </svg>
      {variant === "full" && <span>Aislework</span>}
    </span>
  );
  return href ? (
    <Link className="aw-logo-link" aria-label="Aislework home" href={href}>{mark}</Link>
  ) : mark;
}
