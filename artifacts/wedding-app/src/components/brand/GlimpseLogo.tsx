import { Link } from "wouter";

const artwork = {
  full: { file: "signature", width: 1128, height: 326 },
  champagne: { file: "signature-champagne", width: 1128, height: 326 },
  seal: { file: "seal", width: 944, height: 1124 },
  mark: { file: "monogram", width: 302, height: 326 },
};

export function GlimpseLogo({
  variant = "full",
  className = "",
  href = "/",
}: {
  variant?: keyof typeof artwork;
  className?: string;
  href?: string;
}) {
  const { file, width, height } = artwork[variant];
  const logo = (
    <img
      className={`aw-logo ${className}`}
      data-identity={variant}
      src={`/glimpse/${file}.svg?v=atelier-05`}
      alt="Glimpse Bridal"
      width={width}
      height={height}
    />
  );
  return href ? (
    <Link className="aw-logo-link" aria-label="Glimpse home" href={href}>
      {logo}
    </Link>
  ) : logo;
}
