import { isMastered, petImage, PET_IMAGE_PX, levelLabel } from "@/lib/arenapets/catalog";

/**
 * A pet's artwork at a given level, as a square, `contain`-fitted image (the
 * character is never cropped). Uses the pre-rendered 160/512/1024px files via
 * srcset, so a card downloads ~70KB rather than the full-size art.
 * A pet without artwork shows an explicit placeholder - never another animal.
 */
export function PetArt({
  slug,
  name,
  level,
  sizes = "200px",
  priority = false,
  showMastery = true,
  className = "",
}: {
  slug: string;
  name: string;
  level: number;
  /** CSS `sizes` for the rendered width. */
  sizes?: string;
  priority?: boolean;
  showMastery?: boolean;
  className?: string;
}) {
  const sm = petImage(slug, level, "sm");
  const md = petImage(slug, level, "md");
  const lg = petImage(slug, level, "lg");
  const mastered = showMastery && isMastered(level);
  return (
    <div className={`ap-art ${mastered ? "is-mastered" : ""} ${className}`}>
      {md && sm && lg ? (
        // eslint-disable-next-line @next/next/no-img-element -- pre-sized static webp set, see catalog.ts
        <img
          src={md}
          srcSet={`${sm} ${PET_IMAGE_PX.sm}w, ${md} ${PET_IMAGE_PX.md}w, ${lg} ${PET_IMAGE_PX.lg}w`}
          sizes={sizes}
          width={PET_IMAGE_PX.md}
          height={PET_IMAGE_PX.md}
          alt={`${name}, ${levelLabel(level)}`}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : undefined}
          decoding="async"
          draggable={false}
        />
      ) : (
        <div className="ap-art-missing" role="img" aria-label={`${name}: artwork not available yet`}>
          Artwork coming soon
        </div>
      )}
    </div>
  );
}
