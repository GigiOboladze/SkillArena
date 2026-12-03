-- @local-idempotent (scripts/local-dev.ps1 -Action applylocal may run this directly)
-- ArenaPets: pet catalog, ownership, upgrade prices, spendable-ArenaPoints ledger.
--
-- ADDITIVE ONLY: three new enum types and six new tables. No existing table,
-- column, row or constraint is modified. Student academic data
-- (quiz_attempts, scores, leaderboards) is only READ by this feature, never
-- written. Safe to run twice: every statement is IF NOT EXISTS / ON CONFLICT
-- DO NOTHING, so re-running never duplicates rows or overwrites a Super
-- Admin's later catalog edits.

DO $$ BEGIN CREATE TYPE "PetRarity" AS ENUM ('COMMON', 'RARE', 'EPIC', 'MYTHIC', 'LEGENDARY', 'EXCLUSIVE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "PetAcquisition" AS ENUM ('PURCHASE', 'EXCLUSIVE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "ArenaPointsTxType" AS ENUM ('QUIZ_REWARD', 'PET_PURCHASE', 'PET_EVOLUTION', 'PET_MASTERY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "pet_definitions" (
  "id" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "species" TEXT NOT NULL,
  "element" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "rarity" "PetRarity" NOT NULL,
  "acquisition" "PetAcquisition" NOT NULL DEFAULT 'PURCHASE',
  "price" INTEGER,
  "isListed" BOOLEAN NOT NULL DEFAULT false,
  "isAvailable" BOOLEAN NOT NULL DEFAULT false,
  "displayOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "pet_definitions_pkey" PRIMARY KEY ("id"),
  -- A pet can only be for sale if it is listed, is a purchase pet and has a price.
  CONSTRAINT "pet_definitions_price_check" CHECK ("price" IS NULL OR ("price" > 0 AND "price" <= 100000)),
  CONSTRAINT "pet_definitions_available_check" CHECK (NOT "isAvailable" OR ("isListed" AND "acquisition" = 'PURCHASE' AND "price" IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "pet_definitions_slug_key" ON "pet_definitions"("slug");

CREATE TABLE IF NOT EXISTS "pet_upgrade_tiers" (
  "toLevel" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "price" INTEGER NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "pet_upgrade_tiers_pkey" PRIMARY KEY ("toLevel"),
  CONSTRAINT "pet_upgrade_tiers_level_check" CHECK ("toLevel" BETWEEN 2 AND 5),
  CONSTRAINT "pet_upgrade_tiers_price_check" CHECK ("price" > 0 AND "price" <= 100000)
);

CREATE TABLE IF NOT EXISTS "student_pets" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "petDefinitionId" TEXT NOT NULL,
  "level" INTEGER NOT NULL DEFAULT 1,
  "isEquipped" BOOLEAN NOT NULL DEFAULT false,
  "acquiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "student_pets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "student_pets_level_check" CHECK ("level" BETWEEN 1 AND 5)
);
CREATE UNIQUE INDEX IF NOT EXISTS "student_pets_userId_petDefinitionId_key" ON "student_pets"("userId", "petDefinitionId");
CREATE INDEX IF NOT EXISTS "student_pets_petDefinitionId_idx" ON "student_pets"("petDefinitionId");
-- At most one equipped companion per student (not expressible in schema.prisma).
CREATE UNIQUE INDEX IF NOT EXISTS "student_pets_one_equipped_per_user" ON "student_pets"("userId") WHERE "isEquipped";

CREATE TABLE IF NOT EXISTS "arena_wallets" (
  "userId" TEXT NOT NULL,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "arena_wallets_pkey" PRIMARY KEY ("userId"),
  -- Last line of defence against overspending: the database itself refuses a negative balance.
  CONSTRAINT "arena_wallets_balance_check" CHECK ("balance" >= 0)
);

CREATE TABLE IF NOT EXISTS "arena_points_transactions" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" "ArenaPointsTxType" NOT NULL,
  "amount" INTEGER NOT NULL,
  "quizAttemptId" TEXT,
  "quizTitle" TEXT,
  "petDefinitionId" TEXT,
  "studentPetId" TEXT,
  "fromLevel" INTEGER,
  "toLevel" INTEGER,
  "idempotencyKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "arena_points_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "arena_points_transactions_amount_check" CHECK (
    ("type" = 'QUIZ_REWARD' AND "amount" > 0) OR ("type" <> 'QUIZ_REWARD' AND "amount" < 0)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS "arena_points_transactions_quizAttemptId_key" ON "arena_points_transactions"("quizAttemptId");
CREATE UNIQUE INDEX IF NOT EXISTS "arena_points_transactions_userId_idempotencyKey_key" ON "arena_points_transactions"("userId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "arena_points_transactions_userId_createdAt_idx" ON "arena_points_transactions"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "arena_points_transactions_petDefinitionId_idx" ON "arena_points_transactions"("petDefinitionId");

CREATE TABLE IF NOT EXISTS "pet_catalog_changes" (
  "id" TEXT NOT NULL,
  "actorId" TEXT,
  "target" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pet_catalog_changes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "pet_catalog_changes_createdAt_idx" ON "pet_catalog_changes"("createdAt");

-- Foreign keys
DO $$ BEGIN ALTER TABLE "student_pets" ADD CONSTRAINT "student_pets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "student_pets" ADD CONSTRAINT "student_pets_petDefinitionId_fkey" FOREIGN KEY ("petDefinitionId") REFERENCES "pet_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "arena_wallets" ADD CONSTRAINT "arena_wallets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "arena_points_transactions" ADD CONSTRAINT "arena_points_transactions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "arena_points_transactions" ADD CONSTRAINT "arena_points_transactions_quizAttemptId_fkey" FOREIGN KEY ("quizAttemptId") REFERENCES "quiz_attempts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "arena_points_transactions" ADD CONSTRAINT "arena_points_transactions_petDefinitionId_fkey" FOREIGN KEY ("petDefinitionId") REFERENCES "pet_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "arena_points_transactions" ADD CONSTRAINT "arena_points_transactions_studentPetId_fkey" FOREIGN KEY ("studentPetId") REFERENCES "student_pets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "pet_catalog_changes" ADD CONSTRAINT "pet_catalog_changes_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Initial catalog. ON CONFLICT DO NOTHING: re-running never overwrites later admin edits.
-- Atlas has no artwork yet and AREON is an unreleased exclusive: both stay unlisted and unavailable.
INSERT INTO "pet_definitions" ("id", "slug", "name", "species", "element", "description", "rarity", "acquisition", "price", "isListed", "isAvailable", "displayOrder", "updatedAt") VALUES
  ('pet_zen',    'zen',    'Zen',    'Panda',             'Nature',    'A calm, leaf-loving panda who believes steady effort grows into something unshakeable.', 'COMMON',    'PURCHASE', 20,  true,  true,  10, CURRENT_TIMESTAMP),
  ('pet_kiro',   'kiro',   'Kiro',   'Fox',               'Fire',      'A quick-witted fire fox whose tails burn brighter with every challenge it takes on.',     'RARE',      'PURCHASE', 40,  true,  true,  20, CURRENT_TIMESTAMP),
  ('pet_frost',  'frost',  'Frost',  'Snow Leopard',      'Ice',       'A quiet snow leopard of the high peaks, cool-headed and precise under pressure.',         'RARE',      'PURCHASE', 40,  true,  true,  30, CURRENT_TIMESTAMP),
  ('pet_bolt',   'bolt',   'Bolt',   'Robotic Companion', 'Technology','A curious little robot built for problem-solving, always one upgrade from its next idea.', 'EPIC',      'PURCHASE', 60,  true,  true,  40, CURRENT_TIMESTAMP),
  ('pet_fenrir', 'fenrir', 'Fenrir', 'Wolf',              'Shadow',    'A loyal shadow wolf that moves in silence and never gives up the hunt.',                  'EPIC',      'PURCHASE', 60,  true,  true,  50, CURRENT_TIMESTAMP),
  ('pet_astra',  'astra',  'Astra',  'Celestial Deer',    'Celestial', 'A starlit deer said to appear wherever someone looks up and keeps learning.',            'MYTHIC',    'PURCHASE', 80,  true,  true,  60, CURRENT_TIMESTAMP),
  ('pet_atlas',  'atlas',  'Atlas',  'Griffin',           'Storm',     'A proud storm griffin that rides the strongest winds to reach new heights.',             'MYTHIC',    'PURCHASE', 80,  false, false, 70, CURRENT_TIMESTAMP),
  ('pet_nyx',    'nyx',    'Nyx',    'Dragon',            'Arcane',    'An ancient arcane dragon, rarest of all, that rewards only the most dedicated.',         'LEGENDARY', 'PURCHASE', 100, true,  true,  80, CURRENT_TIMESTAMP),
  ('pet_areon',  'areon',  'AREON',  'Spirit of Growth',  'Arena',     'The Spirit of Growth: Potential, Learn, Compete, Grow.',                                 'EXCLUSIVE', 'EXCLUSIVE', NULL, false, false, 999, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "pet_upgrade_tiers" ("toLevel", "name", "price", "updatedAt") VALUES
  (2, 'Ascension', 50, CURRENT_TIMESTAMP),
  (3, 'Guardian', 100, CURRENT_TIMESTAMP),
  (4, 'Final Evolution', 150, CURRENT_TIMESTAMP),
  (5, 'Mastery', 200, CURRENT_TIMESTAMP)
ON CONFLICT ("toLevel") DO NOTHING;
