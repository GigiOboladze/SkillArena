"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getStaffWith } from "@/lib/staff-guard";
import { hasArtwork, RARITY_ORDER } from "@/lib/arenapets/catalog";
import type { PetRarity } from "@/generated/prisma/client";

/*
 * Super Admin ArenaPets catalog management. Global economy settings, so the
 * capability ("arenapets.manage") belongs to the Super Admin only - checked
 * here on every call, not just by hiding the sidebar link.
 *
 * Edits only ever affect FUTURE transactions: completed purchases/evolutions
 * keep the price recorded in their ledger row. Nothing here deletes a pet
 * definition or touches students' pets or balances (there is deliberately no
 * manual balance editing). Every change is written to pet_catalog_changes.
 */

const MAX_PRICE = 100000;

async function requireManager() {
  const staff = await getStaffWith("arenapets.manage");
  if (!staff || staff.role !== "SUPER_ADMIN") redirect("/admin");
  return staff;
}

function done(query: string): never {
  revalidatePath("/admin/arenapets");
  revalidatePath("/dashboard/arenapets", "layout");
  redirect(`/admin/arenapets?${query}`);
}

function int(v: FormDataEntryValue | null): number | null {
  if (typeof v !== "string" || !/^\d{1,7}$/.test(v.trim())) return null;
  return Number(v.trim());
}

export async function updatePetDefinition(formData: FormData) {
  const actor = await requireManager();
  const id = String(formData.get("id") ?? "");
  const pet = await prisma.petDefinition.findUnique({ where: { id } });
  if (!pet) done("error=pet");

  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const rarity = String(formData.get("rarity") ?? "") as PetRarity;
  const displayOrder = int(formData.get("displayOrder"));
  const priceRaw = String(formData.get("price") ?? "").trim();
  const price = priceRaw === "" ? null : int(priceRaw);
  const isListed = formData.get("isListed") === "on";
  const isAvailable = formData.get("isAvailable") === "on";

  if (!name || name.length > 40) done(`error=name&pet=${pet.slug}`);
  if (description.length > 300) done(`error=description&pet=${pet.slug}`);
  if (displayOrder === null || displayOrder > 10000) done(`error=order&pet=${pet.slug}`);
  const exclusive = pet.acquisition === "EXCLUSIVE";
  // Exclusive pets keep the EXCLUSIVE rarity and can never be priced, listed or sold here.
  if (exclusive ? rarity !== "EXCLUSIVE" : !(RARITY_ORDER as string[]).includes(rarity)) done(`error=rarity&pet=${pet.slug}`);
  if (exclusive && (price !== null || isListed || isAvailable)) done(`error=exclusive&pet=${pet.slug}`);
  if (!exclusive && (price === null || price < 1 || price > MAX_PRICE)) done(`error=price&pet=${pet.slug}`);
  if ((isListed || isAvailable) && !hasArtwork(pet.slug)) done(`error=artwork&pet=${pet.slug}`);
  if (isAvailable && !isListed) done(`error=listed&pet=${pet.slug}`);

  const next = { name, description, rarity, price, displayOrder, isListed, isAvailable };
  const changes = (Object.keys(next) as (keyof typeof next)[])
    .filter((k) => pet[k] !== next[k])
    .map((k) => `${k}: ${JSON.stringify(pet[k])} -> ${JSON.stringify(next[k])}`);
  if (changes.length === 0) done(`saved=${pet.slug}`);

  await prisma.$transaction([
    prisma.petDefinition.update({ where: { id: pet.id }, data: next }),
    prisma.petCatalogChange.create({ data: { actorId: actor.id, target: `pet:${pet.slug}`, summary: changes.join("; ").slice(0, 2000) } }),
  ]);
  done(`saved=${pet.slug}`);
}

export async function updateUpgradeTiers(formData: FormData) {
  const actor = await requireManager();
  const tiers = await prisma.petUpgradeTier.findMany({ orderBy: { toLevel: "asc" } });
  const updates: { toLevel: number; price: number; before: number }[] = [];
  for (const t of tiers) {
    const price = int(formData.get(`price_${t.toLevel}`));
    if (price === null || price < 1 || price > MAX_PRICE) done("error=tier");
    if (price !== t.price) updates.push({ toLevel: t.toLevel, price, before: t.price });
  }
  if (updates.length === 0) done("saved=tiers");
  await prisma.$transaction([
    ...updates.map((u) => prisma.petUpgradeTier.update({ where: { toLevel: u.toLevel }, data: { price: u.price } })),
    prisma.petCatalogChange.create({
      data: {
        actorId: actor.id,
        target: "tiers",
        summary: updates.map((u) => `level ${u.toLevel}: ${u.before} -> ${u.price}`).join("; "),
      },
    }),
  ]);
  done("saved=tiers");
}
