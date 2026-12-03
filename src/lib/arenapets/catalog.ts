// ArenaPets presentation constants shared by server and client code.
//
// Business data (names, prices, rarity, availability, upgrade prices) lives
// in the database (pet_definitions / pet_upgrade_tiers) and is edited by the
// Super Admin - nothing here is a price. This file only knows how a pet is
// DRAWN: artwork paths, stage names and rarity colours.

export type PetRarityKey = "COMMON" | "RARE" | "EPIC" | "MYTHIC" | "LEGENDARY" | "EXCLUSIVE";

export const RARITY_ORDER: PetRarityKey[] = ["COMMON", "RARE", "EPIC", "MYTHIC", "LEGENDARY"];

export const RARITY_LABEL: Record<PetRarityKey, string> = {
  COMMON: "Common",
  RARE: "Rare",
  EPIC: "Epic",
  MYTHIC: "Mythic",
  LEGENDARY: "Legendary",
  EXCLUSIVE: "Exclusive",
};

/** level 1-4 = Stage I-IV, 5 = Mastered (Stage IV artwork + Mastery treatment). */
export const MAX_STAGE = 4;
export const MASTERED_LEVEL = 5;

export const STAGE_ROMAN = ["", "I", "II", "III", "IV"] as const;
export const STAGE_NAME = ["", "Base Form", "Ascension", "Guardian", "Final Evolution"] as const;

export function stageOf(level: number): number {
  return Math.min(Math.max(level, 1), MAX_STAGE);
}
export function isMastered(level: number): boolean {
  return level >= MASTERED_LEVEL;
}
export function levelLabel(level: number): string {
  return isMastered(level) ? "Mastered" : `Stage ${STAGE_ROMAN[stageOf(level)]}`;
}
export function levelName(level: number): string {
  return isMastered(level) ? "Mastered" : STAGE_NAME[stageOf(level)];
}

/**
 * Pets whose complete four-stage artwork is shipped in
 * public/images/arenapets/<slug>/. The server refuses to list or sell a pet
 * that is not here, so a missing file can never show up as a different
 * animal. Add a slug only after its files exist (see docs/ARENAPETS.md).
 */
export const PETS_WITH_ARTWORK = new Set(["zen", "kiro", "frost", "bolt", "fenrir", "astra", "nyx"]);

/** Versioned file names (served immutable, next.config.ts); bump when artwork changes. */
const ART_VERSION = "v1";

export type PetImageSize = "lg" | "md" | "sm";
const SUFFIX: Record<PetImageSize, string> = { lg: "", md: "-md", sm: "-sm" };
/** Pixel width of each pre-rendered square file. */
export const PET_IMAGE_PX: Record<PetImageSize, number> = { lg: 1024, md: 512, sm: 160 };

export function hasArtwork(slug: string): boolean {
  return PETS_WITH_ARTWORK.has(slug);
}

/** Artwork for a pet at a given level (Mastered uses Stage IV art). null when the pet has no artwork. */
export function petImage(slug: string, level: number, size: PetImageSize = "md"): string | null {
  if (!hasArtwork(slug)) return null;
  return `/images/arenapets/${slug}/stage-${stageOf(level)}${SUFFIX[size]}.${ART_VERSION}.webp`;
}

/** Element-specific accent used by the evolution/aura effects (purely visual). */
export const ELEMENT_FX: Record<string, string> = {
  nature: "nature",
  fire: "fire",
  ice: "ice",
  technology: "tech",
  shadow: "shadow",
  celestial: "celestial",
  storm: "storm",
  arcane: "arcane",
};
export function elementFx(element: string): string {
  return ELEMENT_FX[element.trim().toLowerCase()] ?? "arcane";
}

/** Shapes passed from server components to the client UI. */
export type PetDefinitionView = {
  id: string;
  slug: string;
  name: string;
  species: string;
  element: string;
  description: string;
  rarity: PetRarityKey;
  price: number | null;
  isAvailable: boolean;
};

export type OwnedPetView = {
  id: string;
  level: number;
  isEquipped: boolean;
  acquiredAt: string;
  pet: PetDefinitionView;
};

export type UpgradeTierView = { toLevel: number; name: string; price: number };
