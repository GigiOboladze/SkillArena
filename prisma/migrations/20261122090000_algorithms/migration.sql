-- @local-idempotent (scripts/local-dev.ps1 -Action applylocal may run this directly)
-- Algorithms (coding challenges).
--
-- ADDITIVE ONLY: five new enum types and seven new, empty tables. No existing
-- table, column, row or constraint is touched. Safe to run twice.

DO $$ BEGIN CREATE TYPE "AlgorithmStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "AlgorithmDifficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "AlgorithmLanguage" AS ENUM ('JAVASCRIPT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "AlgorithmSubmissionStatus" AS ENUM ('QUEUED', 'RUNNING', 'ACCEPTED', 'PARTIALLY_PASSED', 'WRONG_ANSWER', 'RUNTIME_ERROR', 'TIME_LIMIT_EXCEEDED', 'MEMORY_LIMIT_EXCEEDED', 'OUTPUT_LIMIT_EXCEEDED', 'INTERNAL_ERROR');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "AlgorithmVerdict" AS ENUM ('PASSED', 'WRONG_ANSWER', 'RUNTIME_ERROR', 'TIME_LIMIT_EXCEEDED', 'MEMORY_LIMIT_EXCEEDED', 'OUTPUT_LIMIT_EXCEEDED', 'INTERNAL_ERROR');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "algorithm_challenges" (
  "id" TEXT NOT NULL,
  "status" "AlgorithmStatus" NOT NULL DEFAULT 'DRAFT',
  "programId" TEXT NOT NULL,
  "subjectId" TEXT,
  "authorId" TEXT,
  "publishedRevisionId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "algorithm_challenges_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "algorithm_challenges_publishedRevisionId_key" ON "algorithm_challenges"("publishedRevisionId");
CREATE INDEX IF NOT EXISTS "algorithm_challenges_programId_idx" ON "algorithm_challenges"("programId");
CREATE INDEX IF NOT EXISTS "algorithm_challenges_subjectId_idx" ON "algorithm_challenges"("subjectId");
CREATE INDEX IF NOT EXISTS "algorithm_challenges_status_idx" ON "algorithm_challenges"("status");

CREATE TABLE IF NOT EXISTS "algorithm_revisions" (
  "id" TEXT NOT NULL,
  "challengeId" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "inputFormat" TEXT NOT NULL DEFAULT '',
  "outputFormat" TEXT NOT NULL DEFAULT '',
  "constraints" TEXT NOT NULL DEFAULT '',
  "difficulty" "AlgorithmDifficulty" NOT NULL DEFAULT 'EASY',
  "language" "AlgorithmLanguage" NOT NULL DEFAULT 'JAVASCRIPT',
  "starterCode" TEXT NOT NULL DEFAULT '',
  "referenceSolution" TEXT NOT NULL DEFAULT '',
  "timeLimitMs" INTEGER NOT NULL DEFAULT 2000,
  "memoryLimitMb" INTEGER NOT NULL DEFAULT 128,
  "frozen" BOOLEAN NOT NULL DEFAULT false,
  "validatedAt" TIMESTAMP(3),
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "algorithm_revisions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "algorithm_revisions_challengeId_number_key" ON "algorithm_revisions"("challengeId", "number");

CREATE TABLE IF NOT EXISTS "algorithm_test_cases" (
  "id" TEXT NOT NULL,
  "revisionId" TEXT NOT NULL,
  "order" INTEGER NOT NULL,
  "input" TEXT NOT NULL DEFAULT '',
  "expectedOutput" TEXT NOT NULL DEFAULT '',
  "isHidden" BOOLEAN NOT NULL DEFAULT true,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "explanation" TEXT NOT NULL DEFAULT '',
  "note" TEXT NOT NULL DEFAULT '',
  CONSTRAINT "algorithm_test_cases_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "algorithm_test_cases_revisionId_order_idx" ON "algorithm_test_cases"("revisionId", "order");

CREATE TABLE IF NOT EXISTS "algorithm_target_groups" (
  "id" TEXT NOT NULL,
  "challengeId" TEXT NOT NULL,
  "groupId" TEXT NOT NULL,
  CONSTRAINT "algorithm_target_groups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "algorithm_target_groups_challengeId_groupId_key" ON "algorithm_target_groups"("challengeId", "groupId");
CREATE INDEX IF NOT EXISTS "algorithm_target_groups_groupId_idx" ON "algorithm_target_groups"("groupId");

CREATE TABLE IF NOT EXISTS "algorithm_submissions" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "challengeId" TEXT NOT NULL,
  "revisionId" TEXT NOT NULL,
  "language" "AlgorithmLanguage" NOT NULL DEFAULT 'JAVASCRIPT',
  "sourceCode" TEXT NOT NULL,
  "status" "AlgorithmSubmissionStatus" NOT NULL DEFAULT 'QUEUED',
  "passedCount" INTEGER NOT NULL DEFAULT 0,
  "totalCount" INTEGER NOT NULL DEFAULT 0,
  "message" TEXT,
  "durationMs" INTEGER,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "algorithm_submissions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "algorithm_submissions_studentId_idempotencyKey_key" ON "algorithm_submissions"("studentId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "algorithm_submissions_studentId_challengeId_createdAt_idx" ON "algorithm_submissions"("studentId", "challengeId", "createdAt");
CREATE INDEX IF NOT EXISTS "algorithm_submissions_challengeId_createdAt_idx" ON "algorithm_submissions"("challengeId", "createdAt");
CREATE INDEX IF NOT EXISTS "algorithm_submissions_status_idx" ON "algorithm_submissions"("status");

CREATE TABLE IF NOT EXISTS "algorithm_submission_results" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "testCaseId" TEXT,
  "ordinal" INTEGER NOT NULL,
  "isHidden" BOOLEAN NOT NULL,
  "verdict" "AlgorithmVerdict" NOT NULL,
  "durationMs" INTEGER,
  "actualOutput" TEXT,
  "errorOutput" TEXT,
  CONSTRAINT "algorithm_submission_results_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "algorithm_submission_results_submissionId_idx" ON "algorithm_submission_results"("submissionId");

CREATE TABLE IF NOT EXISTS "algorithm_drafts" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "challengeId" TEXT NOT NULL,
  "revisionId" TEXT,
  "code" TEXT NOT NULL,
  "clientSeq" BIGINT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "algorithm_drafts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "algorithm_drafts_studentId_challengeId_key" ON "algorithm_drafts"("studentId", "challengeId");

-- Foreign keys (each guarded so a re-run is a no-op).
DO $$ BEGIN ALTER TABLE "algorithm_challenges" ADD CONSTRAINT "algorithm_challenges_programId_fkey" FOREIGN KEY ("programId") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_challenges" ADD CONSTRAINT "algorithm_challenges_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_challenges" ADD CONSTRAINT "algorithm_challenges_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_challenges" ADD CONSTRAINT "algorithm_challenges_publishedRevisionId_fkey" FOREIGN KEY ("publishedRevisionId") REFERENCES "algorithm_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_revisions" ADD CONSTRAINT "algorithm_revisions_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "algorithm_challenges"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_test_cases" ADD CONSTRAINT "algorithm_test_cases_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "algorithm_revisions"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_target_groups" ADD CONSTRAINT "algorithm_target_groups_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "algorithm_challenges"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_target_groups" ADD CONSTRAINT "algorithm_target_groups_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "groups"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_submissions" ADD CONSTRAINT "algorithm_submissions_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_submissions" ADD CONSTRAINT "algorithm_submissions_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "algorithm_challenges"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_submissions" ADD CONSTRAINT "algorithm_submissions_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "algorithm_revisions"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_submission_results" ADD CONSTRAINT "algorithm_submission_results_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "algorithm_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_submission_results" ADD CONSTRAINT "algorithm_submission_results_testCaseId_fkey" FOREIGN KEY ("testCaseId") REFERENCES "algorithm_test_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_drafts" ADD CONSTRAINT "algorithm_drafts_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_drafts" ADD CONSTRAINT "algorithm_drafts_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "algorithm_challenges"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "algorithm_drafts" ADD CONSTRAINT "algorithm_drafts_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "algorithm_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
