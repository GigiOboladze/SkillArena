"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/dashboard/arenapets", label: "My Collection", exact: true },
  { href: "/dashboard/arenapets/marketplace", label: "Marketplace" },
  { href: "/dashboard/arenapets/evolution", label: "Evolution" },
];

export function ArenaPetsTabs({ ownedCount }: { ownedCount: number }) {
  const pathname = usePathname();
  return (
    <nav className="ap-tabs" aria-label="ArenaPets">
      {TABS.map((t) => {
        const active = t.exact ? pathname === t.href : pathname.startsWith(t.href);
        return (
          <Link key={t.href} href={t.href} className={`ap-tab ${active ? "is-active" : ""}`} aria-current={active ? "page" : undefined}>
            {t.label}
            {t.exact && ownedCount > 0 && <span className="ap-tab-count">{ownedCount}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
