"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArenaPointIcon } from "@/components/ArenaPointIcon";
import { purchasePetAction } from "@/app/dashboard/arenapets/actions";
import {
  MAX_STAGE,
  RARITY_LABEL,
  RARITY_ORDER,
  STAGE_NAME,
  STAGE_ROMAN,
  petImage,
  type PetDefinitionView,
  type PetRarityKey,
} from "@/lib/arenapets/catalog";
import { PetArt } from "./PetArt";
import { RarityBadge, newRequestKey, rarityClass } from "./bits";
import { useArenaCall } from "./useArenaCall";

type Filter = "ALL" | PetRarityKey;

export function MarketplaceView({
  catalog,
  ownedPetIds,
  balance: serverBalance,
  initialSlug,
}: {
  catalog: PetDefinitionView[];
  ownedPetIds: string[];
  balance: number;
  initialSlug: string | null;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("ALL");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    () => catalog.find((p) => p.slug === initialSlug)?.id ?? catalog.find((p) => !ownedPetIds.includes(p.id))?.id ?? catalog[0]?.id ?? null
  );
  const [previewStage, setPreviewStage] = useState(1);
  const detailRef = useRef<HTMLElement>(null);

  // Prices/balance can be corrected by the server (PRICE_CHANGED); keep local overrides until the next refresh.
  const [priceOverride, setPriceOverride] = useState<Record<string, number>>({});
  const [balance, setBalance] = useState(serverBalance);
  // A fresh server balance (after router.refresh) replaces the local copy - adjusted during render, not in an effect.
  const [seenServerBalance, setSeenServerBalance] = useState(serverBalance);
  if (serverBalance !== seenServerBalance) {
    setSeenServerBalance(serverBalance);
    setBalance(serverBalance);
  }

  const owned = useMemo(() => new Set(ownedPetIds), [ownedPetIds]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((p) => (filter === "ALL" || p.rarity === filter) && (!q || p.name.toLowerCase().includes(q) || p.species.toLowerCase().includes(q)));
  }, [catalog, filter, query]);
  const rarities = useMemo(() => RARITY_ORDER.filter((r) => catalog.some((p) => p.rarity === r)), [catalog]);

  const selected = catalog.find((p) => p.id === selectedId) ?? null;
  const price = selected ? (priceOverride[selected.id] ?? selected.price ?? 0) : 0;

  function select(p: PetDefinitionView) {
    setSelectedId(p.id);
    setPreviewStage(1);
    // On stacked (mobile/tablet) layouts the detail panel sits below the grid.
    if (window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }

  if (catalog.length === 0) {
    return (
      <section className="ap-panel ap-empty">
        <h2>The Marketplace is being restocked</h2>
        <p>No companions are on offer right now. Check back soon - your ArenaPoints are safe.</p>
      </section>
    );
  }

  return (
    <div className="ap-market">
      <section aria-label="Pet catalog" className="min-w-0">
        <div className="ap-filters" role="group" aria-label="Filter by rarity">
          <button type="button" className={`ap-filter is-all ${filter === "ALL" ? "is-active" : ""}`} aria-pressed={filter === "ALL"} onClick={() => setFilter("ALL")}>
            All
          </button>
          {rarities.map((r) => (
            <button
              key={r}
              type="button"
              className={`ap-filter ${rarityClass(r)} ${filter === r ? "is-active" : ""}`}
              aria-pressed={filter === r}
              onClick={() => setFilter(r)}
            >
              {RARITY_LABEL[r]}
            </button>
          ))}
          <input
            type="search"
            className="ap-search"
            placeholder="Search pets"
            aria-label="Search pets by name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {visible.length === 0 ? (
          <p className="ap-panel p-6 text-center text-sm text-rahoot-muted">No pets match this filter.</p>
        ) : (
          <ul className="ap-grid">
            {visible.map((p) => {
              const isOwned = owned.has(p.id);
              const isSel = p.id === selectedId;
              return (
                <li key={p.id} className={`ap-card ${rarityClass(p.rarity)} ${isSel ? "is-selected" : ""}`}>
                  <button type="button" className="ap-card-select" onClick={() => select(p)} aria-pressed={isSel} aria-label={`${p.name}, ${RARITY_LABEL[p.rarity]}`}>
                    <div className="ap-card-badges">
                      <RarityBadge rarity={p.rarity} />
                      {isOwned && <span className="ap-chip is-owned">Owned</span>}
                    </div>
                    <PetArt slug={p.slug} name={p.name} level={1} sizes="160px" />
                    <div className="ap-card-name">
                      <h3>{p.name}</h3>
                    </div>
                    <div className="ap-card-price">
                      <span className="text-rahoot-muted">{p.species}</span>
                      {isOwned ? (
                        <span className="text-xs font-bold text-rahoot-muted">In collection</span>
                      ) : !p.isAvailable ? (
                        <span className="text-xs font-bold text-rahoot-muted">Unavailable</span>
                      ) : (
                        <span className="ap-price">
                          <ArenaPointIcon size={16} />
                          {priceOverride[p.id] ?? p.price}
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {selected && (
        <PetDetail
          key={selected.id}
          ref={detailRef}
          pet={selected}
          price={price}
          balance={balance}
          isOwned={owned.has(selected.id)}
          previewStage={previewStage}
          onPreview={setPreviewStage}
          onPurchased={(newBalance) => {
            setBalance(newBalance);
            router.refresh();
          }}
          onPriceChanged={(p) => setPriceOverride((o) => ({ ...o, [selected.id]: p }))}
          onBalance={setBalance}
        />
      )}
    </div>
  );
}

function PetDetail({
  ref,
  pet,
  price,
  balance,
  isOwned,
  previewStage,
  onPreview,
  onPurchased,
  onPriceChanged,
  onBalance,
}: {
  ref: React.Ref<HTMLElement>;
  pet: PetDefinitionView;
  price: number;
  balance: number;
  isOwned: boolean;
  previewStage: number;
  onPreview: (s: number) => void;
  onPurchased: (balance: number) => void;
  onPriceChanged: (price: number) => void;
  onBalance: (b: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const shortfall = Math.max(0, price - balance);
  const canBuy = pet.isAvailable && !isOwned && shortfall === 0;

  return (
    <aside ref={ref} className={`ap-panel ap-detail ${rarityClass(pet.rarity)}`} aria-label={`${pet.name} details`}>
      <div className="ap-detail-name">
        <h2>{pet.name}</h2>
        <RarityBadge rarity={pet.rarity} />
      </div>
      <p className="ap-meta -mt-2">
        {pet.species} · {pet.element}
      </p>
      <PetArt slug={pet.slug} name={pet.name} level={previewStage} sizes="(min-width: 1024px) 270px, 60vw" priority />
      <p className="ap-desc">{pet.description}</p>

      <div>
        <div className="ap-previews" role="group" aria-label="Preview evolution forms">
          {Array.from({ length: MAX_STAGE }, (_, i) => i + 1).map((s) => (
            <button
              key={s}
              type="button"
              className={`ap-preview ${previewStage === s ? "is-active" : ""}`}
              onClick={() => onPreview(s)}
              aria-pressed={previewStage === s}
              aria-label={`Preview Stage ${STAGE_ROMAN[s]}, ${STAGE_NAME[s]}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- 160px pre-sized thumbnails */}
              <img src={petImage(pet.slug, s, "sm") ?? ""} alt="" loading="lazy" width={160} height={160} />
              {STAGE_ROMAN[s]}
            </button>
          ))}
        </div>
        <p className="ap-note mt-2">
          {previewStage === 1 ? "Stage I · Base Form - this is the form you receive." : `Preview of Stage ${STAGE_ROMAN[previewStage]} · ${STAGE_NAME[previewStage]}.`} Every purchase
          starts at Stage I; later forms are unlocked by evolving.
        </p>
      </div>

      <div className="ap-buy">
        {isOwned ? (
          <>
            <p className="ap-chip is-owned w-fit">Already in your collection</p>
            <Link href="/dashboard/arenapets" className="ap-btn is-block">
              View in Collection
            </Link>
          </>
        ) : !pet.isAvailable ? (
          <p className="ap-alert is-info">{pet.name} is not available for purchase right now.</p>
        ) : (
          <>
            <div className="ap-row">
              <span>Price</span>
              <strong className="ap-price">
                <ArenaPointIcon size={18} />
                {price}
              </strong>
            </div>
            <div className="ap-row">
              <span>Your available ArenaPoints</span>
              <strong>{balance.toLocaleString("en-US")}</strong>
            </div>
            {shortfall > 0 && <p className="ap-shortfall">You need {shortfall} more ArenaPoints.</p>}
            <button type="button" className="ap-btn is-primary is-block is-lg" disabled={!canBuy} onClick={() => setOpen(true)}>
              {canBuy ? `Buy ${pet.name}` : "Not enough ArenaPoints"}
            </button>
          </>
        )}
      </div>

      {open && (
        <PurchaseDialog
          pet={pet}
          price={price}
          balance={balance}
          onClose={() => setOpen(false)}
          onPurchased={onPurchased}
          onPriceChanged={onPriceChanged}
          onBalance={onBalance}
        />
      )}
    </aside>
  );
}

function PurchaseDialog({
  pet,
  price,
  balance,
  onClose,
  onPurchased,
  onPriceChanged,
  onBalance,
}: {
  pet: PetDefinitionView;
  price: number;
  balance: number;
  onClose: () => void;
  onPurchased: (balance: number) => void;
  onPriceChanged: (price: number) => void;
  onBalance: (b: number) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // One key per confirmation: a retry after a lost response reuses it, so the server can never charge twice.
  const keyRef = useRef(newRequestKey());
  const { pending, call } = useArenaCall();
  const [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [done, setDone] = useState<{ balance: number } | null>(null);

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
  }, []);

  async function confirm() {
    setError(null);
    const out = await call(() => purchasePetAction({ petDefinitionId: pet.id, expectedPrice: price, idempotencyKey: keyRef.current }));
    if (!out) return;
    if (out.kind === "unknown") {
      setUnknown(true);
      return;
    }
    setUnknown(false);
    const r = out.result;
    if (r.ok) {
      setDone({ balance: r.balance });
      onPurchased(r.balance);
      return;
    }
    keyRef.current = newRequestKey(); // a definitive answer: the next attempt is a new request
    if (r.code === "PRICE_CHANGED" && typeof r.price === "number") onPriceChanged(r.price);
    if (typeof r.balance === "number") onBalance(r.balance);
    setError(r.message);
  }

  const remaining = balance - price;

  return (
    <dialog
      ref={dialogRef}
      className={`ap-dialog ${rarityClass(pet.rarity)}`}
      aria-labelledby="ap-buy-title"
      onClose={onClose}
      onCancel={(e) => {
        if (pending) e.preventDefault();
      }}
    >
      {done ? (
        <div className="ap-dialog-body ap-success" aria-live="polite">
          <PetArt slug={pet.slug} name={pet.name} level={1} sizes="150px" priority />
          <h2 id="ap-buy-title">{pet.name} joined your collection!</h2>
          <p className="ap-meta">
            Stage I · Base Form · {done.balance.toLocaleString("en-US")} ArenaPoints left
          </p>
          <div className="ap-dialog-actions w-full">
            <button type="button" className="ap-btn" onClick={() => dialogRef.current?.close()}>
              Keep browsing
            </button>
            <Link href="/dashboard/arenapets" className="ap-btn is-primary">
              View Collection
            </Link>
          </div>
        </div>
      ) : (
        <div className="ap-dialog-body">
          <h2 id="ap-buy-title">Confirm purchase</h2>
          <PetArt slug={pet.slug} name={pet.name} level={1} sizes="150px" />
          <div className="ap-summary">
            <div className="ap-row">
              <span>Pet</span>
              <strong>
                {pet.name} · {RARITY_LABEL[pet.rarity]}
              </strong>
            </div>
            <div className="ap-row">
              <span>Current balance</span>
              <strong>{balance} AP</strong>
            </div>
            <div className="ap-row">
              <span>Purchase price</span>
              <strong>{price} AP</strong>
            </div>
            <div className="ap-row is-total">
              <span>Remaining balance</span>
              <strong>{remaining} AP</strong>
            </div>
          </div>
          <p className="ap-note">You receive {pet.name} at Stage I. Your leaderboard score is not affected.</p>
          {unknown && (
            <p className="ap-alert is-info" role="status">
              We couldn&apos;t confirm the result because the connection dropped. Tap &ldquo;Check &amp; retry&rdquo; - it is safe and will never charge you twice.
            </p>
          )}
          {error && (
            <p className="ap-alert" role="alert">
              {error}
            </p>
          )}
          <div className="ap-dialog-actions">
            <button type="button" className="ap-btn" disabled={pending} onClick={() => dialogRef.current?.close()}>
              Cancel
            </button>
            <button type="button" className="ap-btn is-primary" disabled={pending || remaining < 0} onClick={confirm}>
              {pending ? "Confirming..." : unknown ? "Check & retry" : `Confirm · ${price} AP`}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
