# ArenaPets

Cosmetic, collectible companions that students buy and evolve with ArenaPoints.
**Learn → Complete quizzes → Earn ArenaPoints → Buy pets → Evolve → Collect → Keep learning.**
Pets never affect scores, grading, quiz access or leaderboard positions.

## Where things live

| Area | Path |
|---|---|
| Economy (only writer of pets / wallet / ledger) | `src/lib/arenapets/economy.ts` |
| Presentation constants (artwork paths, stage names, rarity) | `src/lib/arenapets/catalog.ts` |
| Student pages | `src/app/dashboard/arenapets/` (My Collection, `marketplace/`, `evolution/`) |
| Student server actions | `src/app/dashboard/arenapets/actions.ts` |
| UI components | `src/components/arenapets/` |
| Styles | `src/app/arenapets.css` (+ rarity / pet-avatar rules at the end of `globals.css`) |
| Super Admin catalog | `src/app/admin/(dashboard)/arenapets/` (capability `arenapets.manage`, Super Admin only) |
| Migration + initial catalog | `prisma/migrations/20261201090000_arenapets/migration.sql` |
| Artwork | `public/images/arenapets/<slug>/stage-<n>[-md|-sm].v1.webp` |
| Tests | `e2e/arenapets-economy.mjs` (economy + concurrency), `e2e/arenapets-ui.mjs` (pages, integration, access) |

## Accounting: Total vs Available ArenaPoints

* **Total ArenaPoints** (academic) is unchanged: still computed live from `quiz_attempts`
  (`lib/quiz.ts`) for leaderboards and stats. ArenaPets never writes to `quiz_attempts`.
* **Available ArenaPoints** (spendable) = `arena_wallets.balance`, a cached sum of the
  append-only ledger `arena_points_transactions`:
  * `QUIZ_REWARD` (+): one row per COMPLETED quiz attempt with score > 0, unique on
    `quizAttemptId`. Rows are created lazily (inside the locked wallet transaction) the
    first time the student's balance is read after the attempt completed. This is also
    how historical points became spendable: no backfill script, nothing granted twice,
    nothing fabricated. FAILED attempts (score 0) give nothing. HootArena and Algorithms
    never create quiz attempts, so they never reach this ledger.
  * `PET_PURCHASE`, `PET_EVOLUTION`, `PET_MASTERY` (−): each records the price actually
    charged, the pet, the level change and the client's idempotency key.
* Spendable points are **not program-scoped** (the leaderboard is): a program / subject /
  group change keeps pets, levels and balance.
* Deleting a quiz later does **not** take back points already credited (FK `SET NULL`;
  the quiz title is snapshotted). The academic total still follows the existing rule.

## Why it can't double-spend

Every balance-changing operation runs in ONE database transaction that:
1. creates the wallet row if needed and locks it (`SELECT … FOR UPDATE`) — all of one
   student's purchases/evolutions/equips are serialized (two tabs, double clicks, retries);
2. syncs quiz credits, replays an already-used idempotency key instead of re-executing;
3. re-reads the price / level / ownership from the database (client values are only used
   to detect stale screens: `PRICE_CHANGED`, `STALE_STAGE`);
4. debits with `UPDATE … WHERE balance >= price`, creates the pet / advances the level
   with `WHERE level = expected`, writes the ledger row.
Any failure rolls everything back. Database constraints back this up: `balance >= 0`,
unique `(userId, petDefinitionId)`, at most one equipped pet per student (partial unique
index), `level BETWEEN 1 AND 5`, unique `(userId, idempotencyKey)`, sign checks on amounts.
Serialization/deadlock errors are retried (max 3 attempts).

Levels: 1–4 = Stage I–IV, 5 = Mastered (Stage IV artwork + gold aura). Prices per step
come from `pet_upgrade_tiers` (50 / 100 / 150 / 200), identical for every rarity.

## Catalog

Seeded by the migration (`ON CONFLICT DO NOTHING`, so re-running never duplicates rows or
overwrites later admin edits):

| Pet | Species | Element | Rarity | Price | Status |
|---|---|---|---|---:|---|
| Zen | Panda | Nature | Common | 20 | available |
| Kiro | Fox | Fire | Rare | 40 | available |
| Frost | Snow Leopard | Ice | Rare | 40 | available |
| Bolt | Robotic Companion | Technology | Epic | 60 | available (see asset note) |
| Fenrir | Wolf | Shadow | Epic | 60 | available |
| Astra | Celestial Deer | Celestial | Mythic | 80 | available |
| Atlas | Griffin | Storm | Mythic | 80 | **unlisted — no artwork** |
| Nyx | Dragon | Arcane | Legendary | 100 | available |
| AREON | Spirit of Growth | Arena | Exclusive | — | **unreleased exclusive** (`acquisition = EXCLUSIVE`, no price, cannot be listed or sold) |

A pet can only be listed/sold if its slug is in `PETS_WITH_ARTWORK` (`catalog.ts`) — the
server enforces this for purchases and for the admin form. To add Atlas later: put
`stage-1..4.v1.webp` (+ `-md`, `-sm`) in `public/images/arenapets/atlas/`, add `"atlas"`
to `PETS_WITH_ARTWORK`, deploy, then tick “Listed” and “Available” in Admin → ArenaPets.

## Asset inventory

Source: `Desktop/ArenaPet/` (copied, never modified). 7 of 8 pets present, 4 stages each,
no duplicates (md5), all real PNG files with an alpha channel. Each stage was trimmed to
its visible pixels, centred on a 1024×1024 transparent canvas (4% margin, downscaled only,
never upscaled) and saved as WebP at 1024 / 512 / 160 px.

| Pet | Source | Stage | Original | Format | Alpha | Output (`public/images/arenapets/`) | Size (1024/512/160) |
|---|---|---|---|---|---|---|---|
| Zen | `ArenaPet/Zen/stage-1.png` | I | 1254×1254 | PNG, RGBA | yes | `zen/stage-1.v1.webp` | 132 / 44 / 9 KB |
| Zen | `ArenaPet/Zen/stage-2.png` | II | 1254×1254 | PNG, RGBA | yes | `zen/stage-2.v1.webp` | 223 / 74 / 15 KB |
| Zen | `ArenaPet/Zen/stage-3.png` | III | 1254×1254 | PNG, RGBA | yes | `zen/stage-3.v1.webp` | 243 / 82 / 16 KB |
| Zen | `ArenaPet/Zen/stage-4.png` | IV | 1254×1254 | PNG, RGBA | yes | `zen/stage-4.v1.webp` | 273 / 92 / 17 KB |
| Kiro | `ArenaPet/Kiro/stage-1.png` | I | 1254×1254 | PNG, RGBA | yes | `kiro/stage-1.v1.webp` | 225 / 75 / 16 KB |
| Kiro | `ArenaPet/Kiro/stage-2.png` | II | 1254×1254 | PNG, RGBA | yes | `kiro/stage-2.v1.webp` | 250 / 84 / 17 KB |
| Kiro | `ArenaPet/Kiro/stage-3.png` | III | 1254×1254 | PNG, RGBA | yes | `kiro/stage-3.v1.webp` | 222 / 77 / 17 KB |
| Kiro | `ArenaPet/Kiro/stage-4.png` | IV | 1254×1254 | PNG, RGBA | yes | `kiro/stage-4.v1.webp` | 260 / 84 / 17 KB |
| Frost | `ArenaPet/Frost/stage-1.png` | I | 1312×1199 | PNG, RGBA | yes | `frost/stage-1.v1.webp` | 189 / 65 / 13 KB |
| Frost | `ArenaPet/Frost/stage-2.png` | II | 1370×1148 | PNG, RGBA | yes | `frost/stage-2.v1.webp` | 203 / 73 / 14 KB |
| Frost | `ArenaPet/Frost/stage-3.png` | III | 1390×1132 | PNG, RGBA | yes | `frost/stage-3.v1.webp` | 245 / 80 / 14 KB |
| Frost | `ArenaPet/Frost/stage-4.png` | IV | 1541×1021 | PNG, RGBA | yes | `frost/stage-4.v1.webp` | 233 / 78 / 15 KB |
| Bolt | `ArenaPet/bolt/stage-1.png` | I | 1312×1199 | PNG, RGBA | yes | `bolt/stage-1.v1.webp` | 206 / 62 / 11 KB |
| Bolt | `ArenaPet/bolt/stage-2.png` | II | 1312×1199 | PNG, RGBA | yes | `bolt/stage-2.v1.webp` | 212 / 69 / 13 KB |
| Bolt | `ArenaPet/bolt/stage-3.png` | III | 1312×1199 | PNG, RGBA | yes | `bolt/stage-3.v1.webp` | 268 / 89 / 17 KB |
| Bolt | `ArenaPet/bolt/stage-4.png` | IV | 1312×1199 | PNG, RGBA | yes | `bolt/stage-4.v1.webp` | 302 / 96 / 18 KB |
| Fenrir | `ArenaPet/Fenrir/stage-1.png` | I | 1312×1199 | PNG, RGBA | yes | `fenrir/stage-1.v1.webp` | 171 / 60 / 13 KB |
| Fenrir | `ArenaPet/Fenrir/stage-2.png` | II | 1460×1078 | PNG, RGBA | yes | `fenrir/stage-2.v1.webp` | 194 / 67 / 14 KB |
| Fenrir | `ArenaPet/Fenrir/stage-3.png` | III | 1536×1024 | PNG, RGBA | yes | `fenrir/stage-3.v1.webp` | 188 / 69 / 14 KB |
| Fenrir | `ArenaPet/Fenrir/stage-4.png` | IV | 1536×1024 | PNG, RGBA | yes | `fenrir/stage-4.v1.webp` | 210 / 75 / 14 KB |
| Astra | `ArenaPet/Astra/stage-1.png` | I | 1312×1199 | PNG, RGBA | yes | `astra/stage-1.v1.webp` | 173 / 59 / 12 KB |
| Astra | `ArenaPet/Astra/stage-2.png` | II | 1217×1293 | PNG, RGBA | yes | `astra/stage-2.v1.webp` | 217 / 75 / 14 KB |
| Astra | `ArenaPet/Astra/stage-3.png` | III | 1312×1199 | PNG, RGBA | yes | `astra/stage-3.v1.webp` | 308 / 105 / 19 KB |
| Astra | `ArenaPet/Astra/stage-4.png` | IV | 1536×1024 | PNG, RGBA | yes | `astra/stage-4.v1.webp` | 405 / 133 / 22 KB |
| Nyx | `ArenaPet/Nyx/stage-1.png` | I | 1254×1254 | PNG, RGBA | yes | `nyx/stage-1.v1.webp` | 170 / 61 / 14 KB |
| Nyx | `ArenaPet/Nyx/stage-2.png` | II | 1254×1254 | PNG, RGBA | yes | `nyx/stage-2.v1.webp` | 237 / 82 / 17 KB |
| Nyx | `ArenaPet/Nyx/stage-3.png` | III | 1254×1254 | PNG, RGBA | yes | `nyx/stage-3.v1.webp` | 223 / 77 / 16 KB |
| Nyx | `ArenaPet/Nyx/stage-4.png` | IV | 1254×1254 | PNG, RGBA | yes | `nyx/stage-4.v1.webp` | 280 / 96 / 19 KB |

**Missing:** Atlas (no folder at all) — kept unlisted. AREON — no artwork, kept unreleased.

**Needs replacement — Bolt (all four stages):** the source PNGs contain a semi-transparent
dark “halo” left over from an imperfect background removal (very visible on light
backgrounds). A heuristic cleanup was applied (dark, low-alpha pixels outside the robot
made transparent); it is much better but still shows a faint grey haze on light mode,
mostly on Stage I. Replace the four Bolt PNGs with properly cut-out versions when
possible, re-run the conversion and bump `ART_VERSION` in `catalog.ts`.

Stage mapping was checked visually for every pet (file names matched the visual
progression in all cases).

## Deploying

1. Deploy as usual. `npm start` runs `prisma migrate deploy` (prestart), which applies
   `20261201090000_arenapets`: additive only (new enums + tables + catalog rows); no
   existing table, column or row is changed. Safe to re-run.
2. No seed step is needed — the catalog ships inside the migration.
3. Existing students' historical quiz points become spendable automatically the first
   time they open ArenaPets.

## Manual test

* **Student:** sidebar → ArenaPets (empty state) → Marketplace → pick a pet → Buy →
  check the confirmation numbers → Confirm → View Collection → Equip → My Profile and
  Leaderboard show the pet → Evolve → Confirm Upgrade → watch the evolution →
  balance updates everywhere; leaderboard points unchanged.
* **Super Admin:** Admin → ArenaPets: edit a price (applies to the next purchase only;
  see Change log), untick “Available” (owners keep their pets), edit evolution prices,
  read recent spending. Atlas/AREON cannot be enabled.
