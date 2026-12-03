"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArenaPointIcon } from "@/components/ArenaPointIcon";
import { upgradePetAction } from "@/app/dashboard/arenapets/actions";
import {
  MASTERED_LEVEL,
  MAX_STAGE,
  STAGE_NAME,
  STAGE_ROMAN,
  elementFx,
  isMastered,
  levelLabel,
  levelName,
  petImage,
  type OwnedPetView,
  type UpgradeTierView,
} from "@/lib/arenapets/catalog";
import { PetArt } from "./PetArt";
import { IconCrown, RarityBadge, newRequestKey, rarityClass } from "./bits";
import { useArenaCall } from "./useArenaCall";

export type HistoryItem = { id: string; amount: number; label: string };

type Phase = "idle" | "charge" | "reveal";

const TIMELINE = [1, 2, 3, 4, 5];

export function EvolutionView({
  owned: serverOwned,
  tiers,
  balance: serverBalance,
  initialId,
  history,
}: {
  owned: OwnedPetView[];
  tiers: UpgradeTierView[];
  balance: number;
  initialId: string | null;
  history: HistoryItem[];
}) {
  const router = useRouter();
  const [owned, setOwned] = useState(serverOwned);
  const [balance, setBalance] = useState(serverBalance);
  // Fresh server data (router.refresh) replaces local copies - adjusted during render, not in an effect.
  const [seen, setSeen] = useState({ serverOwned, serverBalance });
  if (seen.serverOwned !== serverOwned || seen.serverBalance !== serverBalance) {
    setSeen({ serverOwned, serverBalance });
    setOwned(serverOwned);
    setBalance(serverBalance);
  }

  const [selectedId, setSelectedId] = useState(initialId);
  const pet = owned.find((p) => p.id === selectedId) ?? owned[0] ?? null;

  const { pending, call } = useArenaCall();
  const [requestKey, setRequestKey] = useState(newRequestKey);
  const [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [priceOverride, setPriceOverride] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [anim, setAnim] = useState<{ from: number; to: number; before: OwnedPetView } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  // A new pet or stage means a new request (new idempotency key, cleared messages).
  const stageKey = pet ? `${pet.id}:${pet.level}` : "";
  const [seenStageKey, setSeenStageKey] = useState(stageKey);
  if (stageKey !== seenStageKey) {
    setSeenStageKey(stageKey);
    setRequestKey(newRequestKey());
    setError(null);
    setUnknown(false);
    setPriceOverride(null);
  }

  // Preload the next form so the reveal never waits on the network.
  useEffect(() => {
    if (!pet || isMastered(pet.level)) return;
    const src = petImage(pet.pet.slug, Math.min(pet.level + 1, MAX_STAGE), "md");
    if (src) {
      const img = new Image();
      img.src = src;
    }
  }, [pet]);

  if (!pet) {
    return (
      <section className="ap-panel ap-empty">
        <h2>No companions to evolve yet</h2>
        <p>Buy your first pet in the Marketplace, then come back here to evolve it with the ArenaPoints you earn from quizzes.</p>
        <Link href="/dashboard/arenapets/marketplace" className="ap-btn is-primary is-lg">
          Explore Marketplace
        </Link>
      </section>
    );
  }

  // While the evolution sequence plays, render the pre-upgrade snapshot so labels never jump ahead of the animation.
  const view = anim?.before ?? pet;
  const mastered = isMastered(view.level);
  const toLevel = view.level + 1;
  const tier = tiers.find((t) => t.toLevel === toLevel) ?? null;
  const cost = priceOverride ?? tier?.price ?? 0;
  const shortfall = Math.max(0, cost - balance);
  const fx = elementFx(view.pet.element);
  const animating = phase !== "idle";
  const nextIsMastery = toLevel === MASTERED_LEVEL;

  async function confirm() {
    if (!pet || !tier) return;
    setError(null);
    const fromLevel = pet.level;
    const out = await call(() =>
      upgradePetAction({ studentPetId: pet.id, expectedLevel: fromLevel, expectedPrice: cost, idempotencyKey: requestKey })
    );
    if (!out) return;
    if (out.kind === "unknown") {
      setUnknown(true);
      return;
    }
    setUnknown(false);
    const r = out.result;
    if (!r.ok) {
      setRequestKey(newRequestKey());
      if (r.code === "PRICE_CHANGED" && typeof r.price === "number") setPriceOverride(r.price);
      if (typeof r.balance === "number") setBalance(r.balance);
      setError(r.message);
      if (r.code === "STALE_STAGE" || r.code === "ALREADY_MASTERED" || r.code === "NOT_OWNED") router.refresh();
      return;
    }
    // The server has committed the upgrade - only now do we celebrate it.
    const updated = r.pet;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const commit = () => {
      setOwned((list) => list.map((p) => (p.id === updated.id ? updated : p)));
      setBalance(r.balance);
      setToast(
        isMastered(updated.level)
          ? `${updated.pet.name} is now Mastered!`
          : `${updated.pet.name} evolved to Stage ${STAGE_ROMAN[updated.level]} · ${STAGE_NAME[updated.level]}`
      );
      router.refresh(); // re-reads balance, collection and the equipped avatar everywhere
    };
    if (reduced || r.replayed) {
      commit();
      return;
    }
    setAnim({ from: fromLevel, to: updated.level, before: pet });
    setPhase("charge");
    timers.current.push(
      window.setTimeout(() => setPhase("reveal"), 900),
      window.setTimeout(() => {
        commit();
        setPhase("idle");
        setAnim(null);
      }, 1900)
    );
  }

  return (
    <>
      {owned.length > 1 && (
        <div className="ap-picks" role="group" aria-label="Choose a pet to evolve">
          {owned.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`ap-pick ${rarityClass(p.pet.rarity)} ${p.id === view.id ? "is-active" : ""}`}
              aria-pressed={p.id === view.id}
              disabled={animating}
              onClick={() => {
                setSelectedId(p.id);
                window.history.replaceState(null, "", `/dashboard/arenapets/evolution?pet=${encodeURIComponent(p.id)}`);
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- 160px thumbnail */}
              <img src={petImage(p.pet.slug, p.level, "sm") ?? ""} alt="" width={160} height={160} />
              <span>
                {p.pet.name}
                <small>{levelLabel(p.level)}</small>
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="ap-evo">
        <section className={`ap-panel ap-stagebox ${rarityClass(view.pet.rarity)}`} data-fx={fx} aria-label={`${view.pet.name} evolution`}>
          <div className="ap-stagebox-head">
            <div className="flex items-center gap-3">
              <h2>{view.pet.name}</h2>
              <RarityBadge rarity={view.pet.rarity} />
              {view.isEquipped && <span className="ap-chip is-equipped">Equipped</span>}
            </div>
            <span className="ap-chip">
              {view.pet.species} · {view.pet.element}
            </span>
          </div>

          {mastered && !anim ? (
            <div className="ap-compare is-single">
              <div className="ap-form">
                <PetArt slug={view.pet.slug} name={view.pet.name} level={view.level} sizes="(min-width: 1024px) 300px, 70vw" priority />
                <span className="ap-chip is-mastered">
                  <IconCrown className="h-3.5 w-3.5" /> Mastered
                </span>
                <p className="ap-form-stage">Every stage complete. {view.pet.name} has reached its final form.</p>
              </div>
            </div>
          ) : (
            <div className="ap-compare" data-phase={phase}>
              <div className="ap-form">
                <span className="ap-form-label">Current form</span>
                <div className="ap-evo-stage">
                  <span className="ap-fx-ring" aria-hidden />
                  {anim ? (
                    <>
                      <div className="ap-evo-from w-full">
                        <PetArt slug={view.pet.slug} name={view.pet.name} level={anim.from} sizes="(min-width: 1024px) 280px, 60vw" />
                      </div>
                      {phase === "reveal" && (
                        <div className="ap-evo-to w-full">
                          <PetArt slug={view.pet.slug} name={view.pet.name} level={anim.to} sizes="(min-width: 1024px) 280px, 60vw" priority />
                        </div>
                      )}
                      <span className="ap-particles" aria-hidden>
                        {Array.from({ length: 14 }, (_, i) => (
                          <i key={i} style={{ "--i": i, "--a": `${-70 + i * 10}deg` } as React.CSSProperties} />
                        ))}
                      </span>
                    </>
                  ) : (
                    <PetArt slug={view.pet.slug} name={view.pet.name} level={view.level} sizes="(min-width: 1024px) 280px, 60vw" priority />
                  )}
                </div>
                <span className="ap-form-stage">
                  {anim && phase === "reveal" ? levelLabel(anim.to) : levelLabel(view.level)} ·{" "}
                  {anim && phase === "reveal" ? levelName(anim.to) : levelName(view.level)}
                </span>
              </div>

              <div className="ap-arrow" aria-hidden>
                <small>{nextIsMastery ? "Mastery" : "Evolution"}</small>
                <span className="ap-arrow-line" />
                <span className="ap-price text-sm">
                  <ArenaPointIcon size={16} />
                  {cost}
                </span>
              </div>

              <div className="ap-form is-next">
                <span className="ap-form-label">{nextIsMastery ? "Mastered" : "Next form"}</span>
                <PetArt
                  slug={view.pet.slug}
                  name={view.pet.name}
                  level={Math.min(toLevel, MASTERED_LEVEL)}
                  sizes="(min-width: 1024px) 280px, 60vw"
                />
                <span className="ap-form-stage">
                  {nextIsMastery ? "Mastered · Stage IV with Mastery aura" : `Stage ${STAGE_ROMAN[toLevel]} · ${STAGE_NAME[toLevel]}`}
                </span>
              </div>
            </div>
          )}

          <ol className="ap-timeline" aria-label="Evolution progress">
            {TIMELINE.map((lvl) => {
              const done = view.level > lvl || (lvl === MASTERED_LEVEL && mastered);
              const current = view.level === lvl && !mastered;
              const next = lvl === toLevel && !mastered;
              const isMasteryNode = lvl === MASTERED_LEVEL;
              const state = done ? "completed" : current ? "current" : next ? "next upgrade" : "locked";
              return (
                <li
                  key={lvl}
                  className={`ap-tl ${done ? "is-done" : ""} ${current ? "is-current" : ""} ${next ? "is-next" : ""} ${isMasteryNode ? "is-mastery" : ""}`}
                  aria-label={`${isMasteryNode ? "Mastery" : `Stage ${STAGE_ROMAN[lvl]}`}: ${state}`}
                >
                  <span className="ap-tl-dot">{isMasteryNode ? <IconCrown /> : STAGE_ROMAN[lvl]}</span>
                  <span className="ap-tl-name">{isMasteryNode ? "Mastery" : STAGE_NAME[lvl]}</span>
                </li>
              );
            })}
          </ol>
        </section>

        <aside className="ap-panel ap-upgrade" aria-label="Upgrade summary">
          {mastered ? (
            <>
              <h3>Progression complete</h3>
              <p className="ap-note">
                {view.pet.name} is Mastered - no further upgrades exist and nothing more can be charged. Its rarity stays {view.pet.rarity.toLowerCase()}.
              </p>
              <Link href="/dashboard/arenapets" className="ap-btn is-block">
                Back to collection
              </Link>
            </>
          ) : (
            <>
              <h3>{nextIsMastery ? "Mastery upgrade" : "Evolution upgrade"}</h3>
              <div className="ap-upgrade-next">
                {/* eslint-disable-next-line @next/next/no-img-element -- 160px thumbnail */}
                <img src={petImage(view.pet.slug, Math.min(toLevel, MAX_STAGE), "sm") ?? ""} alt="" width={160} height={160} />
                <div>
                  <b>{nextIsMastery ? "Mastered" : `Stage ${STAGE_ROMAN[toLevel]} · ${STAGE_NAME[toLevel]}`}</b>
                  <span>{nextIsMastery ? "Gold aura and Mastered status" : "A new visual form for your companion"}</span>
                </div>
              </div>
              <div className="ap-summary">
                <div className="ap-row">
                  <span>Available ArenaPoints</span>
                  <strong data-testid="evo-balance">{balance.toLocaleString("en-US")}</strong>
                </div>
                <div className="ap-row">
                  <span>{nextIsMastery ? "Mastery cost" : "Evolution cost"}</span>
                  <strong>{cost}</strong>
                </div>
                <div className="ap-row is-total">
                  <span>Remaining balance</span>
                  <strong>{shortfall > 0 ? "—" : (balance - cost).toLocaleString("en-US")}</strong>
                </div>
              </div>
              {shortfall > 0 && <p className="ap-shortfall">You need {shortfall} more ArenaPoints.</p>}
              {unknown && (
                <p className="ap-alert is-info" role="status">
                  We couldn&apos;t confirm the result because the connection dropped. &ldquo;Check &amp; retry&rdquo; is safe - you will never be charged twice.
                </p>
              )}
              {error && (
                <p className="ap-alert" role="alert">
                  {error}
                </p>
              )}
              <button
                type="button"
                className="ap-btn is-primary is-block is-lg"
                disabled={!tier || shortfall > 0 || pending || animating}
                onClick={confirm}
              >
                {pending ? "Confirming..." : animating ? "Evolving..." : unknown ? "Check & retry" : nextIsMastery ? `Confirm Mastery · ${cost} AP` : `Confirm Upgrade · ${cost} AP`}
              </button>
              <p className="ap-note">Spending ArenaPoints never lowers your leaderboard score.</p>
            </>
          )}

          {history.length > 0 && (
            <div className="ap-recent mt-auto pt-2">
              <p className="ap-eyebrow mb-2">Recent activity</p>
              <ul className="ap-history">
                {history.map((h) => (
                  <li key={h.id}>
                    <span className="truncate">{h.label}</span>
                    <b className={h.amount > 0 ? "is-plus" : ""}>
                      {h.amount > 0 ? "+" : ""}
                      {h.amount}
                    </b>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>

      {toast && (
        <div className="ap-toast" role="status" aria-live="polite">
          <IconCrown className="h-4 w-4 text-amber-300" />
          {toast}
        </div>
      )}
    </>
  );
}
