"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  IconBug,
  IconCode,
  IconGamepad,
  IconHome,
  IconLayers,
  IconLogout,
  IconMessage,
  IconPaw,
  IconQuiz,
  IconShield,
  IconTrophy,
  IconUser,
  IconUsers,
} from "./Icons";

/**
 * Icons are referenced by name (not passed as JSX) so the server layouts
 * can build the nav list as plain data.
 */
const ICONS = {
  home: IconHome,
  trophy: IconTrophy,
  bug: IconBug,
  message: IconMessage,
  user: IconUser,
  quiz: IconQuiz,
  gamepad: IconGamepad,
  users: IconUsers,
  shield: IconShield,
  layers: IconLayers,
  code: IconCode,
  paw: IconPaw,
} as const;

export type SidebarIcon = keyof typeof ICONS;

export type SidebarItem = {
  href: string;
  label: string;
  icon: SidebarIcon;
  /** Only highlight on an exact path match (for the section's root page). */
  exact?: boolean;
  /** Small red count bubble, e.g. open bug reports. Hidden when 0 / undefined. */
  count?: number;
  /** Short label for the phone bottom tab bar (falls back to `label`). */
  shortLabel?: string;
  /** Shown directly in the phone tab bar (max 4) when there are more items than fit; the rest go under "More". */
  primary?: boolean;
};

const MAX_TABS = 5;

function isActive(pathname: string, item: SidebarItem) {
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function Count({ value }: { value?: number }) {
  if (!value) return null;
  return <span className="sa-nav-count">{value > 99 ? "99+" : value}</span>;
}

/**
 * Shared navigation for the student area and the admin area.
 *
 * - From `lg` up: a left sidebar (logo, nav, then the signed-in user,
 *   theme switch and log out pinned to the bottom).
 * - Below `lg`: a slim top bar (logo, theme, log out) plus an app-style
 *   bottom tab bar. Menus with more than five items show the role's main
 *   destinations (`primary`) and a "More" sheet listing every section.
 *
 * It is a client component only because the active-item highlight needs
 * `usePathname()`. Which items appear (e.g. Super-Admin-only links) is
 * decided by the server layout that passes `items` - this component just
 * renders what it is given. Log out still submits the existing server action.
 */
export function AppSidebar({
  homeHref,
  areaLabel,
  items,
  userName,
  userDetail,
  logoutAction,
}: {
  homeHref: string;
  /** Small tag next to the wordmark, e.g. "Admin". */
  areaLabel?: string;
  items: SidebarItem[];
  userName: string;
  userDetail: string | null;
  logoutAction: () => Promise<void>;
  /** Kept for compatibility: phones/tablets now always get the bottom tab bar. */
  bottomNav?: boolean;
}) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);

  // Phones/tablets: everything fits in the tab bar for small menus (students);
  // bigger staff menus show their role's main destinations plus "More".
  const needsMore = items.length > MAX_TABS;
  const tabs = needsMore
    ? (items.some((i) => i.primary) ? items.filter((i) => i.primary) : items).slice(0, MAX_TABS - 1)
    : items;
  const activeInMore = needsMore && items.some((i) => !tabs.includes(i) && isActive(pathname, i));
  const moreCount = needsMore ? items.filter((i) => !tabs.includes(i)).reduce((n, i) => n + (i.count ?? 0), 0) : 0;

  const closeMore = useCallback(() => {
    setMoreOpen(false);
    moreBtn.current?.focus();
  }, []);

  // Sheet focus handling: focus the first item, trap Tab inside, Esc closes.
  useEffect(() => {
    if (!moreOpen) return;
    const el = sheet.current;
    const focusables = () => [...(el?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? [])];
    focusables()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMore();
      } else if (e.key === "Tab") {
        const f = focusables();
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [moreOpen, closeMore]);

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="sa-sidebar" aria-label="Main navigation">
        <div className="sa-sidebar-inner">
          <Link href={homeHref} className="flex flex-col items-start gap-2 px-2" aria-label="SkillArena home">
            <Logo size={38} priority />
            {areaLabel && <span className="sa-area-tag">{areaLabel}</span>}
          </Link>

          <nav className="sa-sidebar-nav mt-8 flex flex-col gap-1">
            {items.map((item) => {
              const Icon = ICONS[item.icon];
              const active = isActive(pathname, item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`sa-nav-item ${active ? "is-active" : ""}`}
                >
                  <Icon className="h-5 w-5" />
                  <span className="flex-1">{item.label}</span>
                  <Count value={item.count} />
                </Link>
              );
            })}
          </nav>

          <div className="mt-auto flex flex-col gap-3 pt-4">
            <div className="sa-sidebar-user">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-rahoot-ink">{userName}</p>
                {userDetail && <p className="truncate text-xs text-rahoot-muted">{userDetail}</p>}
              </div>
              <ThemeToggle />
            </div>
            <form action={logoutAction}>
              <button type="submit" className="sa-nav-item w-full">
                <IconLogout className="h-5 w-5" />
                <span>Log out</span>
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* Phone / tablet top bar: brand + quick account actions */}
      <header className="sa-topbar has-bottomnav">
        <div className="sa-topbar-row">
          <Link href={homeHref} className="flex min-w-0 items-center gap-2" aria-label="SkillArena home">
            <Logo size={28} priority />
            {areaLabel && <span className="sa-area-tag">{areaLabel}</span>}
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {!needsMore && (
              <form action={logoutAction}>
                <button type="submit" className="sa-icon-btn" aria-label="Log out">
                  <IconLogout className="h-5 w-5" />
                </button>
              </form>
            )}
          </div>
        </div>
      </header>

      {/* Phone / tablet bottom tab bar */}
      <nav
        className="sa-bottomnav"
        aria-label="Main navigation"
        style={{ gridTemplateColumns: `repeat(${tabs.length + (needsMore ? 1 : 0)}, minmax(0, 1fr))` }}
      >
        {tabs.map((item) => {
          const Icon = ICONS[item.icon];
          const active = isActive(pathname, item);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`sa-tab ${active ? "is-active" : ""}`}
            >
              <span className="sa-tab-icon">
                <Icon className="h-[22px] w-[22px]" />
                <Count value={item.count} />
              </span>
              <span className="sa-tab-label">{item.shortLabel ?? item.label}</span>
            </Link>
          );
        })}
        {needsMore && (
          <button
            ref={moreBtn}
            type="button"
            className={`sa-tab ${activeInMore || moreOpen ? "is-active" : ""}`}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-controls="sa-more-sheet"
            onClick={() => setMoreOpen((o) => !o)}
          >
            <span className="sa-tab-icon">
              <IconMore className="h-[22px] w-[22px]" />
              <Count value={moreCount} />
            </span>
            <span className="sa-tab-label">More</span>
          </button>
        )}
      </nav>

      {needsMore && moreOpen && (
        <div className="sa-sheet-backdrop" onClick={closeMore}>
          <div
            id="sa-more-sheet"
            ref={sheet}
            className="sa-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="All sections"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sa-sheet-handle" aria-hidden />
            <div className="sa-sheet-user">
              <div className="min-w-0">
                <p className="truncate font-bold text-rahoot-ink">{userName}</p>
                {userDetail && <p className="truncate text-sm text-rahoot-muted">{userDetail}</p>}
              </div>
              <button type="button" className="sa-icon-btn" aria-label="Close menu" onClick={closeMore}>
                <IconClose className="h-5 w-5" />
              </button>
            </div>
            <nav className="sa-sheet-grid" aria-label="All sections">
              {items.map((item) => {
                const Icon = ICONS[item.icon];
                const active = isActive(pathname, item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`sa-sheet-item ${active ? "is-active" : ""}`}
                    onClick={() => setMoreOpen(false)}
                  >
                    <span className="sa-sheet-icon">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="sa-sheet-label">{item.label}</span>
                    <Count value={item.count} />
                  </Link>
                );
              })}
            </nav>
            <form action={logoutAction}>
              <button type="submit" className="sa-sheet-item sa-sheet-logout w-full">
                <span className="sa-sheet-icon">
                  <IconLogout className="h-5 w-5" />
                </span>
                <span>Log out</span>
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

function IconMore({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className={className} aria-hidden>
      <rect x="4" y="4" width="6" height="6" rx="1.5" />
      <rect x="14" y="4" width="6" height="6" rx="1.5" />
      <rect x="4" y="14" width="6" height="6" rx="1.5" />
      <rect x="14" y="14" width="6" height="6" rx="1.5" />
    </svg>
  );
}

function IconClose({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" className={className} aria-hidden>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
