import { Link } from "wouter";

export function GlimpseLogo({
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
        <path strokeWidth="2.5" d="M39.5 12.5C36 7 30 4.5 24.6 4.5 14 4.5 6 12.7 6 23s8.4 17.5 18.7 17.5c8 0 14.3-4 17.5-10.8L44 25H26"/>
        <path strokeWidth="1.45" d="M35 7.5C26.5 3 15 11 13.6 23.8 12.8 32.2 17 40 24.6 40M43.2 24.9C39.7 36.1 31.6 39 22.5 37.8"/>
        <path fill="currentColor" stroke="none" d="M43.5 3.5Q44.7 13.6 53 15Q44.7 16.2 43.5 26Q42.2 16.2 34 15Q42.2 13.6 43.5 3.5Z"/>
      </svg>
      {variant === "full" && <span>Glimpse</span>}
    </span>
  );
  return href ? (
    <Link className="aw-logo-link" aria-label="Glimpse home" href={href}>{mark}</Link>
  ) : mark;
}
