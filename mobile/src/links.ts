// The scanner never passes a raw QR payload to a browser or operating system.
export const origin = "https://www.glimpsebridal.com";
export const shopUrl = origin + "/catalog";
const accepted = new Set([origin, "https://glimpsebridal.com"]);
const publicRoute = /^\/(?:try\/[A-Za-z0-9_-]{16,160}|boutique\/[a-z0-9][a-z0-9-]{0,119})\/?$/;

function parse(raw: string) {
  if (!raw || raw.length > 4096 || /[\\\u0000-\u001f]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

export function invitation(raw: string): string | null {
  const url = parse(raw.trim());
  if (!url || !accepted.has(url.origin) || !publicRoute.test(url.pathname)) return null;
  // Never forward fragments, tracking parameters, session keys or personal data.
  return origin + url.pathname.replace(/\/$/, "");
}

export type Destination =
  { kind: "internal"; url: string } | { kind: "external"; label: string; url: string } | { kind: "block" };

export function destination(raw: string): Destination {
  const parsed = parse(raw);
  if (!parsed) return { kind: "block" };
  if (parsed.origin === origin && parsed.protocol === "https:") {
    return { kind: "internal", url: parsed.href };
  }
  if (parsed.protocol === "https:" && parsed.hostname) {
    return { kind: "external", label: parsed.hostname, url: parsed.href };
  }
  if (["sms:", "mailto:", "tel:"].includes(parsed.protocol)) {
    return { kind: "external", label: parsed.protocol.slice(0, -1), url: raw };
  }
  return { kind: "block" };
}
