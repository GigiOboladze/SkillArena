"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArenaPointIcon } from "@/components/ArenaPointIcon";
import { equipPetAction, unequipPetAction } from "@/app/dashboard/arenapets/actions";
import {
  MASTERED_LEVEL,
  isMastered,
  levelLabel,
  levelName,
  petImage,
  type OwnedPetView,
  type UpgradeTierView,
} from "@/lib/arenapets/catalog";
import { PetArt } from "./PetArt";
import { RarityBadge, StageSteps, rarityClass } from "./bits";
import { useArenaCall } from "./useArenaCall";

function nextPrice(level: number, tiers: UpgradeTierView[]) {
  return level >= MASTERED_LEVEL ? null : (tiers.find((t) => t.toLevel === level + 1)?.price ?? null);
}

function evolutionHref(id: string) {
  return `/dashboard/arenapets/evolution?pet=${encodeURIComponent(id)}`;
}

export function CollectionView({
  owned,
  tiers,
  balance,
  collectible,
}: {
  owned: OwnedPetView[];
  tiers: UpgradeTierView[];
  balance: number;
  collectible: number;
}) {
  const router = useRouter();
  const { pending, call } = useArenaCall();
  const [message, setMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (owned.length === 0) return <EmptyCollection balance={balance} />;

  const equipped = owned.find((p) => p.isEquipped) ?? null;
  const featured = equipped ?? owned[0];
  const mastered = owned.filter((p) => isMastered(p.level)).length;
  const completion = collectible > 0 ? Math.round((owned.length / collectible) * 100) : 0;

  async function toggleEquip(p: OwnedPetView) {
    setBusyId(p.id);
    setMessage(null);
    const out = await call(() => (p.isEquipped ? unequipPetAction(p.id) : equipPetAction(p.id)));
    setBusyId(null);
    if (!out) return;
    if (out.kind === "unknown") {
      setMessage("Connection problem - refreshing to show the current state.");
    } else if (!out.result.ok) {
      setMessage(out.result.message);
    }
    // Equipping changes nothing that costs points; just re-read the server state.
    router.refresh();
  }

  return (
    <div className="ap-coll">
      {/* Featured companion */}
      <section className={`ap-panel ap-feature ${rarityClass(featured.pet.rarity)}`} aria-label="Featured companion">
        <div className="ap-feature-top">
          <span className="ap-eyebrow">{featured.isEquipped ? "Equipped companion" : "Not equipped yet"}</span>
          <RarityBadge rarity={featured.pet.rarity} />
        </div>
        <PetArt slug={featured.pet.slug} name={featured.pet.name} level={featured.level} sizes="(min-width: 1024px) 300px, 70vw" priority />
        <div>
          <h2 className="ap-feature-name">{featured.pet.name}</h2>
          <p className="ap-meta">
            {featured.pet.species} · {featured.pet.element}
          </p>
        </div>
        <div className="ap-card-stage">
          <span>
            {levelLabel(featured.level)}
            {!isMastered(featured.level) && ` · ${levelName(featured.level)}`}
          </span>
          <StageSteps level={featured.level} />
        </div>
        <div className="ap-feature-actions">
          {isMastered(featured.level) ? (
            <span className="ap-btn" aria-disabled>
              Fully mastered
            </span>
          ) : (
            <Link href={evolutionHref(featured.id)} className="ap-btn is-primary">
              Evolve
              <span className="ap-price">
                <ArenaPointIcon size={16} />
                {nextPrice(featured.level, tiers)}
              </span>
            </Link>
          )}
          <button type="button" className="ap-btn" disabled={pending} onClick={() => toggleEquip(featured)}>
            {busyId === featured.id ? "Saving..." : featured.isEquipped ? "Unequip" : "Equip"}
          </button>
        </div>
      </section>

      <div className="flex min-w-0 flex-col gap-3">
        <div className="ap-stats">
          <div className="ap-stat">
            <div className="ap-stat-value">{owned.length}</div>
            <div className="ap-stat-label">Pets owned</div>
          </div>
          <div className="ap-stat">
            <div className="ap-stat-value">{completion}%</div>
            <div className="ap-stat-label">
              Collection ({owned.length}/{collectible})
            </div>
            <div className="ap-progress" aria-hidden>
              <span style={{ width: `${Math.min(completion, 100)}%` }} />
            </div>
          </div>
          <div className="ap-stat">
            <div className="ap-stat-value">{equipped ? equipped.pet.name : "None"}</div>
            <div className="ap-stat-label">Companion</div>
          </div>
          <div className="ap-stat">
            <div className="ap-stat-value">{mastered}</div>
            <div className="ap-stat-label">Mastered</div>
          </div>
        </div>

        {message && (
          <p className="ap-alert" role="status">
            {message}
          </p>
        )}

        <div className="ap-section-head">
          <h2 className="ap-section-title">Your companions</h2>
          {owned.length < collectible && (
            <Link href="/dashboard/arenapets/marketplace" className="ap-btn">
              Explore Marketplace
            </Link>
          )}
        </div>

        <ul className="ap-grid">
          {owned.map((p) => {
            const price = nextPrice(p.level, tiers);
            const done = isMastered(p.level);
            return (
              <li
                key={p.id}
                className={`ap-card ${rarityClass(p.pet.rarity)} ${p.isEquipped ? "is-equipped" : ""} ${done ? "is-mastered" : ""}`}
              >
                <div className="ap-card-badges">
                  <RarityBadge rarity={p.pet.rarity} />
                  {p.isEquipped ? (
                    <span className="ap-chip is-equipped">Equipped</span>
                  ) : done ? (
                    <span className="ap-chip is-mastered">Mastered</span>
                  ) : null}
                </div>
                <PetArt slug={p.pet.slug} name={p.pet.name} level={p.level} sizes="170px" />
                <div className="ap-card-name">
                  <h3>{p.pet.name}</h3>
                </div>
                <div className="ap-card-stage">
                  <span>{done ? "Mastered" : `${levelLabel(p.level)} · ${levelName(p.level)}`}</span>
                  <StageSteps level={p.level} />
                </div>
                <div className="ap-card-actions">
                  {done ? (
                    <span className="ap-btn" aria-disabled>
                      Complete
                    </span>
                  ) : (
                    <Link href={evolutionHref(p.id)} className="ap-btn is-primary" aria-label={`Evolve ${p.pet.name} for ${price} ArenaPoints`}>
                      Evolve
                      <span className="ap-price">
                        <ArenaPointIcon size={14} />
                        {price}
                      </span>
                    </Link>
                  )}
                  <button
                    type="button"
                    className="ap-btn"
                    disabled={pending}
                    onClick={() => toggleEquip(p)}
                    aria-pressed={p.isEquipped}
                    aria-label={p.isEquipped ? `Unequip ${p.pet.name}` : `Equip ${p.pet.name}`}
                  >
                    {busyId === p.id ? "..." : p.isEquipped ? "Unequip" : "Equip"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function EmptyCollection({ balance }: { balance: number }) {
  const teaser = ["kiro", "nyx", "astra"];
  return (
    <section className="ap-panel ap-empty">
      <div className="ap-empty-art" aria-hidden>
        {teaser.map((slug) => (
          // eslint-disable-next-line @next/next/no-img-element -- decorative silhouettes of real catalog art
          <img key={slug} src={petImage(slug, 1, "md") ?? ""} alt="" />
        ))}
      </div>
      <h2>Your journey begins here.</h2>
      <p>Earn ArenaPoints by completing quizzes and discover your first companion.</p>
      <p className="ap-chip">
        <ArenaPointIcon size={16} /> {balance.toLocaleString("en-US")} ArenaPoints available
      </p>
      <Link href="/dashboard/arenapets/marketplace" className="ap-btn is-primary is-lg">
        Explore Marketplace
      </Link>
    </section>
  );
}
