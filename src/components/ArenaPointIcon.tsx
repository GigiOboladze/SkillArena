import Image from "next/image";

// The official ArenaPoint coin (public/brand/arenapoint.png): a transparent,
// square-padded PNG derived from the supplied asset - the original files are
// kept untouched in brand-source/. The supplied SVG only wraps the same PNG,
// so it is not vector art. next/image serves a resized copy per display size.
const SIZES = { xs: 16, sm: 20, md: 28, lg: 44, xl: 96 } as const;

// Inline sizes (<= 32px, i.e. every leaderboard/table row) use one tiny
// pre-resized copy (64px = 2x of the largest such size) through a plain
// <img>. A leaderboard renders this icon hundreds of times; as next/image
// each copy carried its own srcset of /_next/image URLs (~600 references,
// ~150KB of the leaderboard HTML). One shared URL is also one cached fetch.
// The file name is versioned so it can be served immutable (next.config.ts):
// regenerate under a new name if brand/arenapoint.png ever changes.
const SMALL_SRC = "/brand/arenapoint-64.v1.webp";
const SMALL_MAX = 32;

export type ArenaPointSize = keyof typeof SIZES;

/**
 * The single ArenaPoints currency icon. Decorative by default (the number
 * next to it carries the meaning); pass `label` when the icon stands alone.
 */
export function ArenaPointIcon({
  size = "sm",
  label,
  className = "",
  priority = false,
}: {
  size?: ArenaPointSize | number;
  label?: string;
  className?: string;
  priority?: boolean;
}) {
  const px = typeof size === "number" ? size : SIZES[size];
  if (px <= SMALL_MAX && !priority) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- deliberate, see SMALL_SRC
      <img
        src={SMALL_SRC}
        width={px}
        height={px}
        alt={label ?? ""}
        aria-hidden={label ? undefined : true}
        decoding="async"
        className={`sa-ap-icon ${className}`}
        style={{ width: px, height: px }}
      />
    );
  }
  return (
    <Image
      src="/brand/arenapoint.png"
      width={px}
      height={px}
      alt={label ?? ""}
      aria-hidden={label ? undefined : true}
      priority={priority}
      className={`sa-ap-icon ${className}`}
      style={{ width: px, height: px }}
    />
  );
}

/** "<coin> 1,240" - a number of ArenaPoints with the coin, aligned on the text baseline. */
export function ArenaPoints({
  value,
  size = "sm",
  className = "",
  suffix,
}: {
  value: number | string;
  size?: ArenaPointSize | number;
  className?: string;
  suffix?: string;
}) {
  return (
    <span className={`sa-ap ${className}`}>
      <ArenaPointIcon size={size} />
      <span className="sa-ap-value">{typeof value === "number" ? value.toLocaleString() : value}</span>
      {suffix && <span className="sa-ap-suffix">{suffix}</span>}
      <span className="sr-only"> ArenaPoints</span>
    </span>
  );
}
