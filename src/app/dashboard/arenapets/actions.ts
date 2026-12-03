"use server";

import { revalidatePath } from "next/cache";
import { getCurrentStudent } from "@/lib/session";
import { checkRateLimit } from "@/lib/rate-limit";
import { equipPet, purchasePet, unequipPet, upgradePet, type ArenaResult } from "@/lib/arenapets/economy";

/*
 * Student-facing ArenaPets actions. The student is ALWAYS the session's
 * student - no action accepts a user id. Prices, ownership, levels and the
 * balance are all re-read on the server inside economy.ts; the values the
 * client sends (expected price / level) are only used to detect that the
 * student was looking at stale data, never as the amount to charge.
 */

const UNAUTHORIZED: ArenaResult = { ok: false, code: "UNAUTHORIZED", message: "Your session has ended. Please log in again." };
const SLOW_DOWN: ArenaResult = { ok: false, code: "CONFLICT", message: "Too many requests. Please wait a moment." };

function refresh() {
  // The equipped companion appears on these pages; they render it live.
  revalidatePath("/dashboard/arenapets", "layout");
  revalidatePath("/dashboard/profile");
  revalidatePath("/dashboard/leaderboard");
  revalidatePath("/dashboard");
}

async function student() {
  const s = await getCurrentStudent();
  if (!s) return null;
  // Generous: a student clicking around normally never gets near this.
  if (!checkRateLimit(`arenapets:${s.id}`, 40, 60_000)) return "limited" as const;
  return s;
}

export async function purchasePetAction(input: { petDefinitionId: string; expectedPrice: number; idempotencyKey: string }): Promise<ArenaResult> {
  const s = await student();
  if (!s) return UNAUTHORIZED;
  if (s === "limited") return SLOW_DOWN;
  const result = await purchasePet(s.id, input ?? {});
  if (result.ok) refresh();
  return result;
}

export async function upgradePetAction(input: {
  studentPetId: string;
  expectedLevel: number;
  expectedPrice: number;
  idempotencyKey: string;
}): Promise<ArenaResult> {
  const s = await student();
  if (!s) return UNAUTHORIZED;
  if (s === "limited") return SLOW_DOWN;
  const result = await upgradePet(s.id, input ?? {});
  if (result.ok) refresh();
  return result;
}

export async function equipPetAction(studentPetId: string): Promise<ArenaResult> {
  const s = await student();
  if (!s) return UNAUTHORIZED;
  if (s === "limited") return SLOW_DOWN;
  const result = await equipPet(s.id, studentPetId);
  if (result.ok) refresh();
  return result;
}

export async function unequipPetAction(studentPetId: string): Promise<ArenaResult> {
  const s = await student();
  if (!s) return UNAUTHORIZED;
  if (s === "limited") return SLOW_DOWN;
  const result = await unequipPet(s.id, studentPetId);
  if (result.ok) refresh();
  return result;
}
