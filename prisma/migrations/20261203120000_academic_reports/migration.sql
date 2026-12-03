-- @local-idempotent (scripts/local-dev.ps1 -Action applylocal may run this directly)
-- Academic Reports: the minimum durable history the four PDF reports need.
--
-- ADDITIVE ONLY. Three new NULLABLE columns, one new foreign key, two new
-- indexes. No existing row, column, constraint or index is modified or
-- dropped, nothing is backfilled, and every statement is guarded so the file
-- is safe to run more than once.
--
-- 1. quiz_attempts."submissionSnapshot" (JSONB): written once when an attempt
--    is submitted - the graded questions/options and the student's selection.
--    Existing attempts keep NULL (their report says it was reconstructed from
--    the current quiz content, see src/lib/reports/data.ts). No fake history
--    is written for them.
-- 2. hoot_questions."presentedAt": stamped when the host first shows a
--    question. Existing rows keep NULL.
-- 3. hoot_players."userId": optional link to the signed-in student account
--    that joined. Existing players stay anonymous (NULL). ON DELETE SET NULL
--    so deleting an account never deletes game history. The unique index on
--    ("gameId","userId") cannot collide with existing rows: they are all
--    NULL, and Postgres treats NULLs as distinct.

ALTER TABLE "quiz_attempts" ADD COLUMN IF NOT EXISTS "submissionSnapshot" JSONB;

ALTER TABLE "hoot_questions" ADD COLUMN IF NOT EXISTS "presentedAt" TIMESTAMP(3);

ALTER TABLE "hoot_players" ADD COLUMN IF NOT EXISTS "userId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "hoot_players_gameId_userId_key" ON "hoot_players"("gameId", "userId");

CREATE INDEX IF NOT EXISTS "hoot_players_userId_idx" ON "hoot_players"("userId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hoot_players_userId_fkey') THEN
    ALTER TABLE "hoot_players"
      ADD CONSTRAINT "hoot_players_userId_fkey" FOREIGN KEY ("userId")
      REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
