import "@/app/arenapets.css";
import { Select } from "@/components/ui/Select";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getStaffWith } from "@/lib/staff-guard";
import { ArenaPointIcon } from "@/components/ArenaPointIcon";
import { PetArt } from "@/components/arenapets/PetArt";
import { RarityBadge, rarityClass } from "@/components/arenapets/bits";
import { RARITY_LABEL, RARITY_ORDER, hasArtwork, type PetRarityKey } from "@/lib/arenapets/catalog";
import { updatePetDefinition, updateUpgradeTiers } from "./actions";

const ERRORS: Record<string, string> = {
  pet: "That pet no longer exists.",
  name: "Name is required (max 40 characters).",
  description: "Description is too long (max 300 characters).",
  order: "Display order must be a whole number between 0 and 10000.",
  rarity: "Choose a valid rarity.",
  price: "Purchase pets need a whole-number price between 1 and 100000.",
  exclusive: "Exclusive pets (like AREON) cannot be priced, listed or sold until their rules are approved.",
  artwork: "This pet cannot be listed or sold: its four-stage artwork is not in the app yet.",
  listed: "A pet must be listed in the Marketplace before it can be available for purchase.",
  tier: "Upgrade prices must be whole numbers between 1 and 100000.",
};

const TX_LABEL: Record<string, string> = {
  QUIZ_REWARD: "Quiz reward",
  PET_PURCHASE: "Purchase",
  PET_EVOLUTION: "Evolution",
  PET_MASTERY: "Mastery",
};

export default async function AdminArenaPetsPage({ searchParams }: PageProps<"/admin/arenapets">) {
  // Global economy settings: Super Admin only (404 for everyone else, not just a hidden link).
  const staff = await getStaffWith("arenapets.manage");
  if (!staff || staff.role !== "SUPER_ADMIN") notFound();

  const sp = await searchParams;
  const error = typeof sp.error === "string" ? (ERRORS[sp.error] ?? null) : null;
  const errorPet = typeof sp.pet === "string" ? sp.pet : null;
  const saved = typeof sp.saved === "string" ? sp.saved : null;

  const [pets, tiers, owners, spent, petCount, studentsWithPets, recent, changes] = await Promise.all([
    prisma.petDefinition.findMany({ orderBy: [{ displayOrder: "asc" }, { name: "asc" }] }),
    prisma.petUpgradeTier.findMany({ orderBy: { toLevel: "asc" } }),
    prisma.studentPet.groupBy({ by: ["petDefinitionId"], _count: { _all: true } }),
    prisma.arenaPointsTransaction.aggregate({ where: { amount: { lt: 0 } }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.studentPet.count(),
    prisma.studentPet.groupBy({ by: ["userId"] }).then((r) => r.length),
    prisma.arenaPointsTransaction.findMany({
      where: { type: { not: "QUIZ_REWARD" } },
      orderBy: { createdAt: "desc" },
      take: 15,
      select: {
        id: true,
        type: true,
        amount: true,
        fromLevel: true,
        toLevel: true,
        createdAt: true,
        user: { select: { firstName: true, lastName: true } },
        petDefinition: { select: { name: true } },
      },
    }),
    prisma.petCatalogChange.findMany({
      orderBy: { createdAt: "desc" },
      take: 12,
      select: { id: true, target: true, summary: true, createdAt: true, actor: { select: { username: true } } },
    }),
  ]);
  const ownersByPet = new Map(owners.map((o) => [o.petDefinitionId, o._count._all]));
  const fmt = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ");

  return (
    <div className="ap ap-admin flex flex-col gap-6">
      <section className="sa-pg-hero">
        <div className="relative z-[1] min-w-0">
          <span className="sa-pg-eyebrow">Economy</span>
          <h1 className="sa-pg-title">ArenaPets</h1>
          <p className="sa-pg-lead">
            Catalog, prices and availability. Changes apply to future purchases only - completed transactions keep their recorded
            price, and disabling a pet never removes it from students who own it. Spending never affects academic scores.
          </p>
        </div>
      </section>

      {error && (
        <p className="ap-alert" role="alert">
          {errorPet ? `${errorPet}: ` : ""}
          {error}
        </p>
      )}
      {saved && (
        <p className="text-sm font-medium text-green-400" role="status">
          Saved {saved === "tiers" ? "upgrade prices" : saved}.
        </p>
      )}

      <div className="ap-stats">
        <div className="ap-stat">
          <div className="ap-stat-value">{petCount}</div>
          <div className="ap-stat-label">Pets owned (all students)</div>
        </div>
        <div className="ap-stat">
          <div className="ap-stat-value">{studentsWithPets}</div>
          <div className="ap-stat-label">Students with a pet</div>
        </div>
        <div className="ap-stat">
          <div className="ap-stat-value">{Math.abs(spent._sum.amount ?? 0).toLocaleString("en-US")}</div>
          <div className="ap-stat-label">ArenaPoints spent</div>
        </div>
        <div className="ap-stat">
          <div className="ap-stat-value">{spent._count._all}</div>
          <div className="ap-stat-label">Spending transactions</div>
        </div>
      </div>

      <section className="flex flex-col gap-3" aria-label="Pet catalog">
        <h2 className="ap-section-title">Catalog</h2>
        <ul className="flex flex-col gap-3">
          {pets.map((p) => {
            const art = hasArtwork(p.slug);
            const exclusive = p.acquisition === "EXCLUSIVE";
            return (
              <li key={p.id} className={`ap-panel ${rarityClass(p.rarity as PetRarityKey)} p-4`}>
                <form action={updatePetDefinition} className="grid grid-cols-1 gap-3 lg:grid-cols-[88px_1fr] lg:items-start">
                  <input type="hidden" name="id" value={p.id} />
                  <div className="mx-auto w-[88px]">
                    <PetArt slug={p.slug} name={p.name} level={1} sizes="88px" />
                  </div>
                  <div className="flex min-w-0 flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-base">{p.name}</strong>
                      <RarityBadge rarity={p.rarity as PetRarityKey} />
                      <span className="ap-chip">
                        {p.species} · {p.element}
                      </span>
                      <span className={`ap-chip ${art ? "is-owned" : ""}`}>{art ? "Artwork complete" : "Artwork missing"}</span>
                      {exclusive && <span className="ap-chip">Exclusive · not purchasable</span>}
                      <span className="ap-chip">
                        {ownersByPet.get(p.id) ?? 0} owner{(ownersByPet.get(p.id) ?? 0) === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <label className="sa-pg-field">
                        Name
                        <input name="name" defaultValue={p.name} required maxLength={40} className="sa-pg-input" />
                      </label>
                      <label className="sa-pg-field">
                        Rarity
                        <Select name="rarity" defaultValue={p.rarity} className="sa-pg-input" disabled={exclusive}>
                          {(exclusive ? (["EXCLUSIVE"] as PetRarityKey[]) : RARITY_ORDER).map((r) => (
                            <option key={r} value={r}>
                              {RARITY_LABEL[r]}
                            </option>
                          ))}
                        </Select>
                        {exclusive && <input type="hidden" name="rarity" value="EXCLUSIVE" />}
                      </label>
                      <label className="sa-pg-field">
                        Price (AP)
                        <input
                          name="price"
                          type="number"
                          min={1}
                          max={100000}
                          defaultValue={p.price ?? ""}
                          disabled={exclusive}
                          required={!exclusive}
                          className="sa-pg-input"
                        />
                      </label>
                      <label className="sa-pg-field">
                        Display order
                        <input name="displayOrder" type="number" min={0} max={10000} defaultValue={p.displayOrder} className="sa-pg-input" />
                      </label>
                    </div>
                    <label className="sa-pg-field">
                      Description
                      <textarea name="description" defaultValue={p.description} maxLength={300} rows={2} className="sa-pg-input" />
                    </label>
                    <div className="flex flex-wrap items-center gap-4 text-sm">
                      <label className="inline-flex items-center gap-2">
                        <input type="checkbox" name="isListed" defaultChecked={p.isListed} disabled={exclusive || !art} /> Listed in Marketplace
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input type="checkbox" name="isAvailable" defaultChecked={p.isAvailable} disabled={exclusive || !art} /> Available for purchase
                      </label>
                      <button type="submit" className="ap-btn is-primary ml-auto">
                        Save {p.name}
                      </button>
                    </div>
                  </div>
                </form>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="ap-panel p-4" aria-label="Evolution prices">
        <h2 className="ap-section-title mb-1">Evolution &amp; Mastery prices</h2>
        <p className="ap-note mb-3">Shared by every regular pet regardless of rarity. Each value is the price of that single step.</p>
        <form action={updateUpgradeTiers} className="flex flex-wrap items-end gap-3">
          {tiers.map((t) => (
            <label key={t.toLevel} className="sa-pg-field w-40">
              {t.toLevel === 5 ? "Mastery" : `Stage ${["", "", "II", "III", "IV"][t.toLevel]} · ${t.name}`}
              <input name={`price_${t.toLevel}`} type="number" min={1} max={100000} defaultValue={t.price} required className="sa-pg-input" />
            </label>
          ))}
          <button type="submit" className="ap-btn is-primary">
            Save prices
          </button>
        </form>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="ap-panel p-4" aria-label="Recent spending">
          <h2 className="ap-section-title mb-3">Recent spending (read-only)</h2>
          {recent.length === 0 ? (
            <p className="ap-note">No purchases yet.</p>
          ) : (
            <ul className="ap-history">
              {recent.map((t) => (
                <li key={t.id}>
                  <span className="truncate">
                    {fmt(t.createdAt)} · {t.user.firstName} {t.user.lastName} · {TX_LABEL[t.type]} {t.petDefinition?.name ?? ""}
                    {t.type !== "PET_PURCHASE" && t.fromLevel ? ` (${t.fromLevel}→${t.toLevel})` : ""}
                  </span>
                  <b className="ap-price">
                    <ArenaPointIcon size={14} />
                    {t.amount}
                  </b>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="ap-panel p-4" aria-label="Catalog change log">
          <h2 className="ap-section-title mb-3">Change log</h2>
          {changes.length === 0 ? (
            <p className="ap-note">No catalog changes yet.</p>
          ) : (
            <ul className="ap-history">
              {changes.map((c) => (
                <li key={c.id} className="flex-col !items-start">
                  <span className="text-[0.72rem]">
                    {fmt(c.createdAt)} · {c.actor?.username ?? "deleted user"} · {c.target}
                  </span>
                  <b className="break-all font-medium">{c.summary}</b>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
