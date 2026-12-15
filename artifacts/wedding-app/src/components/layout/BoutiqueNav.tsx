import { ChartNoAxesCombined, CalendarDays, Store, BookOpen, CreditCard, Inbox, Layers3 } from "lucide-react";
import { GlimpseLogo } from "@/components/brand/GlimpseLogo";
const sections = [
  ["/sales", "Sales overview", ChartNoAxesCombined],
  ["/catalog", "Gown catalog", Layers3],
  ["/lookbooks", "Lookbooks", BookOpen],
  ["/leads", "Fitting requests", Inbox],
  ["/calendar", "Calendar", CalendarDays],
  ["/storefront", "Storefront", Store],
  ["/dashboard", "Account & billing", CreditCard],
] as const;
export function BoutiqueNav({ showBrand = true }: { showBrand?: boolean }) {
  return (
    <div className="workroom-nav">
      {showBrand && (
        <div className="workroom-brand">
          <GlimpseLogo />
          <span>Shop workspace</span>
        </div>
      )}
      <nav aria-label="Shop workspace">
        {sections.map(([url, label, Icon]) => (
          <a
            key={url}
            href={url}
            aria-current={location.pathname === url ? "page" : undefined}
          >
            <Icon size={15} />
            {label}
          </a>
        ))}
      </nav>
    </div>
  );
}
