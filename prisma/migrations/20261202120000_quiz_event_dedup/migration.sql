-- @local-idempotent (scripts/local-dev.ps1 -Action applylocal may run this directly)
-- Quiz anti-cheat: idempotent tab-switch events.
--
-- ADDITIVE ONLY: one new NULLABLE column and one new unique index on
-- quiz_attempt_events. No existing row, column or constraint is modified or
-- dropped; existing events keep "clientEventId" = NULL, and Postgres treats
-- NULLs as distinct in a unique index, so historical rows can never collide.
-- The client now stamps every reported departure with a random id, and the
-- server inserts it with ON CONFLICT DO NOTHING - a retried or duplicated
-- report is counted exactly once. Safe to run twice (IF NOT EXISTS).

ALTER TABLE "quiz_attempt_events" ADD COLUMN IF NOT EXISTS "clientEventId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "quiz_attempt_events_attemptId_clientEventId_key"
  ON "quiz_attempt_events"("attemptId", "clientEventId");
