import { RARITY_LABEL, MAX_STAGE, isMastered, stageOf, type PetRarityKey } from "@/lib/arenapets/catalog";

export function rarityClass(r: PetRarityKey) {
  return `r-${r.toLowerCase()}`;
}

export function IconSpark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M12 2.5c.5 4.6 2.3 7 7.5 8.1v1.8c-5.2 1.1-7 3.5-7.5 8.1h-1.9c-.5-4.6-2.3-7-7.6-8.1v-1.8c5.3-1.1 7.1-3.5 7.6-8.1H12Z" />
    </svg>
  );
}

export function IconCrown({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M3 7.5 7.6 11 12 4.5 16.4 11 21 7.5 19.2 18H4.8L3 7.5Zm2 12h14v1.6H5v-1.6Z" />
    </svg>
  );
}

/** Rarity pill. Colour comes from the surrounding r-* class (or its own). */
export function RarityBadge({ rarity }: { rarity: PetRarityKey }) {
  return (
    <span className={`ap-rarity ${rarityClass(rarity)}`}>
      <IconSpark />
      {RARITY_LABEL[rarity]}
    </span>
  );
}

/** Compact evolution progress: four stage bars and a Mastery crown. */
export function StageSteps({ level }: { level: number }) {
  const stage = stageOf(level);
  return (
    <span className="ap-steps" role="img" aria-label={isMastered(level) ? "Mastered" : `Stage ${stage} of ${MAX_STAGE}`}>
      {Array.from({ length: MAX_STAGE }, (_, i) => (
        <span key={i} className={i < stage ? "is-done" : ""} />
      ))}
      <IconCrown className={isMastered(level) ? "is-done" : ""} />
    </span>
  );
}

/** Small client-side idempotency key: one per confirmation, reused for safe retries. */
export function newRequestKey(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}
