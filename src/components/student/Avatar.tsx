/**
 * Student avatar circle.
 *
 * Shows the student's equipped ArenaPets companion (`pet`, at its CURRENT
 * evolution stage - see getEquippedPetAvatars) when they have one, otherwise
 * their initials on a colour picked deterministically from their id (so the
 * same student always gets the same colour on every page). Every place that
 * shows a student goes through this one component.
 */
const HUES = [265, 200, 330, 150, 25, 285, 175, 0];

function hueFor(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return HUES[h % HUES.length];
}

import type { CSSProperties } from "react";

/** The equipped pet as returned by getEquippedPetAvatars (src is derived from slug + level, never stored). */
export type AvatarPet = { src: string; name: string; level: number; rarity: string };

export function Avatar({
  seed,
  firstName,
  lastName,
  size = 44,
  src,
  pet,
  className = "",
}: {
  seed: string;
  firstName: string;
  lastName: string;
  size?: number;
  src?: string | null;
  pet?: AvatarPet | null;
  className?: string;
}) {
  const hue = hueFor(seed);
  const initials = `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();

  if (pet) {
    return (
      <span
        className={`sa-avatar is-pet r-${pet.rarity.toLowerCase()} ${pet.level >= 5 ? "is-mastered" : ""} ${className}`}
        style={{ "--av-size": `${size}px` } as CSSProperties}
        title={`${firstName} ${lastName} - companion: ${pet.name}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 160px pre-sized pet thumbnail, shared cached URL */}
        <img src={pet.src} alt={`${pet.name} (companion)`} loading="lazy" decoding="async" width={160} height={160} />
      </span>
    );
  }

  return (
    <span
      className={`sa-avatar ${className}`}
      // Only the two numbers that vary go inline; the size maths and the
      // gradient live in .sa-avatar (globals.css). Leaderboards render hundreds
      // of these, so a short style attribute adds up.
      style={{ "--av-h": hue, "--av-size": `${size}px` } as CSSProperties}
      aria-hidden
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- pet images will be small static assets
        <img src={src} alt="" className="h-full w-full rounded-full object-cover" />
      ) : (
        initials
      )}
    </span>
  );
}
