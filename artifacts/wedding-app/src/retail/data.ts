import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
export type Pref = { shape: string; neckline: string; fabric: string; budget: number };
export const empty: Pref = { shape: "", neckline: "", fabric: "", budget: 0 };
export const filters = {
  shape: ["A-line", "Ball gown", "Fitted", "Sheath"],
  neckline: ["Sweetheart", "V-neck", "Square", "High", "Off-shoulder", "Strapless", "One shoulder"],
  fabric: ["Lace", "Satin", "Tulle", "Crepe", "Chiffon"],
};
type Details = {
  silhouette?: string | null;
  neckline?: string | null;
  fabric?: string | null;
  priceCents?: number | null;
};
export function score(d: Details, p: Pref) {
  const matches = (s: string | undefined | null, q: string) =>
    Boolean(q && s?.toLowerCase().includes(q.toLowerCase()));
  return (
    4 * Number(matches(d.silhouette, p.shape)) +
    2 * Number(matches(d.neckline, p.neckline)) +
    2 * Number(matches(d.fabric, p.fabric)) +
    (p.budget && d.priceCents ? (d.priceCents <= 100 * p.budget ? 2 : -8) : 0)
  );
}
export type Look = {
  requested: boolean;
  id: number;
  dress: number;
  style: string;
  position: number | null;
  shared: boolean;
  token: string;
  status: string;
  image: string;
  votes: number;
};
export type Slot = {
  fittingRoom?: number;
  gown?: string;
  id: number;
  shop: number;
  starts: string;
  minutes: number;
  mine: boolean;
  lead: number | null;
  email: string;
};
export type Room = {
  preferences: Pref;
  stylist: boolean;
  follow: boolean;
  confirmed: boolean;
  poll: string | null;
  looks: Look[];
  slots: Slot[];
  shopAddress: string;
  followAvailable: boolean;
};
export type Lead = {
  id: number;
  shop: number;
  book: number;
  email: string;
  name: string;
  stage: string;
  gown: string;
  sku: string;
  source: string;
  amount: number;
  notes: string;
  product: number;
  dress: number;
  created: string;
  starts: string | null;
  slot: number | null;
};
export type Gown = {
  id: number;
  sku: string;
  style: string;
  price: number | null;
  status: string;
  tried: number;
  saves: number;
} & Details;
export type Client = {
  stage?: string | null;
  room: number;
  book: number;
  shop: number;
  email: string;
  styles: string[];
  favorites: number[];
  tried: number;
  votes: number;
  preferences: Pref;
  latest: string;
  source: string;
};
export type Shop = {
  id: number;
  name: string;
  slug: string;
  book: number | null;
  address: string;
  follow: boolean;
  delay: number;
};
export type Book = {
  id: number;
  shop: number;
  token: string;
  active: boolean;
  name: string | null;
  purpose: string;
  used: number;
  expires: string;
  visitors: number;
};
export type Overview = {
  moreLeads:boolean; moreClients:boolean;
  totals: [{total:number;won:number;booked:number;active:number;sold:number}];
  revenue: {product:number;amount:number}[];
  stores: Shop[];
  books: Book[];
  slots: Slot[];
  clients: Client[];
  inventory: Gown[];
  leads: Lead[];
  funnel: { source: string; visits: number; engaged: number; requests: number }[];
  usage: [{ balance: number; plan: string; paid: boolean; threshold: number; continuity: boolean }];
  messages: { purpose: string; sent: number; failed: number }[];
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  smsEnabled: boolean;
};
export const money = (amount: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount % 100 ? 2 : 0,
  }).format(amount / 100);
export const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
export async function call<T = unknown>(path: string, body?: object): Promise<T> {
  const response = await fetch("/api/retail/" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value)
    throw new Error(value?.error || "We couldn't reach the boutique. Please retry.");
  return value as T;
}
export function useOverview() {
  return useQuery({
    queryKey: ["retail"],
    queryFn: () => call<Overview>("shop", { action: "overview" }),
    refetchInterval: 45000,
    retry: 1,
    staleTime: 8000,
  });
}
export function useCommand() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cmd: object) => call("shop", cmd),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["retail"] }),
  });
}
const memory = new Map<string, string>();
export function privateKey(scope: string) {
  const name = "glimpse:" + scope;
  const existing = memory.get(name);
  if (existing) return existing;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(name);
  } catch {
    /* Ephemeral mode */
  }
  const value =
    saved ||
    Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
  memory.set(name, value);
  try {
    localStorage.setItem(name, value);
  } catch {
    /* Private windows */
  }
  return value;
}
export function clearKey(scope: string) {
  memory.delete("glimpse:" + scope);
  try {
    localStorage.removeItem("glimpse:" + scope);
  } catch {
    /* Ephemeral */
  }
}
export function copy(value: string) {
  return navigator.clipboard.writeText(value).catch(() => window.prompt("Copy link", value));
}
