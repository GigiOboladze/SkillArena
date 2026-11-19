# SkillArena – Pre-demo QA checklist (living document)

Branch: `qa/pre-demo-stabilization` (local, not pushed). Pass 1: 2026-11-19.

## Environment used (safe by construction)
- No `.env` in the working copy; the sandbox has no route to any remote/production database.
- Local Postgres 16. Disposable database `skillarena_qa`, cloned from the local test DB. Its data is synthetic:
  `aud-*` demo accounts from `e2e/qa-seed.mjs` and the `e2e-*-admin` fixtures from `e2e/qa-seed-fixture-admins.mjs`.
- Production build (`next build` + `NODE_ENV=production tsx server.ts`) on :3200, with a DB pool of 5 to mirror production.
- Browsers: Chromium 153 with desktop and mobile emulation. **Firefox / WebKit: BLOCKED.** Their binaries cannot be downloaded in this sandbox (network allowlist).

How to re-run:
1. `QA_SEED_CONFIRM=1 AUDIT_PW=… npx tsx e2e/qa-seed.mjs`
2. `npx tsx e2e/qa-seed-fixture-admins.mjs`
3. `SMOKE_BASE_URL=http://localhost:3000 AUDIT_PW=… npm run test:all`
4. For the full viewport × theme sweep: `npx tsx e2e/qa-crawl.mjs` (about 15 min).

All `qa-*` suites refuse to run unless `DATABASE_URL` is local.

Statuses: PASS · FAIL · BLOCKED · NOT IMPLEMENTED · NOT TESTED

## 1. Inventory (source of truth: the code)
- **Roles:** STUDENT, SUPER_ADMIN, ADMIN (legacy), LECTURER, JUNIOR_CAPTAIN, MIDDLE_CAPTAIN, SENIOR_CAPTAIN, SUCCESS_MANAGER.
  - Capabilities: `src/lib/authz.ts`.
  - Data scoping: `src/lib/scope.ts`.
- **Pages:** 69.
  - Student: /dashboard, leaderboard, profile, news, inco, bug-reports(+new); /quiz/[id], q/[index], review, result, answers.
  - Admin: 36 pages under /admin.
  - HootArena: /hootarena, join/[pin], play/[id].
  - Legacy homework: /homeworks/*, /join/*, /play/*, /my-homeworks.
  - Other: /inco/status, /login, /.
- **Route handlers:** `/attachments/[id]` (bug-report images) and `/admin/student-files/[id]` (note images).
- **Server actions:** 75 exported, across 25 `"use server"` files.
- **Socket.IO:**
  - `/` (legacy LIVE): lobby:join, host:join/start/next/end/restart, student:answer.
  - `/hootarena`: player:join, host:join/start/next/end, player:answer.
- **Key models:**
  - People and structure: User, Program, Subject, Group, StudentSubjectGroup.
  - Quizzes: Homework (+QuizTargetGroup, Question, Option), QuizAttempt (@@unique student+quiz), AttemptAnswer, QuizAttemptEvent.
  - Staff records: StudentNote (+attachments), ScheduleEntry, Cohort (+members/captains), CaptainStudent, CaptainSupervision, LecturerAssignment.
  - IncoSubmission: stores no student id (anonymous by design).
  - BugReport (+attachments).
  - HootGame, HootQuestion, HootOption, HootPlayer, HootResponse.

## 2. Test matrix

| Area | Suite(s) | Happy / negative / edge / security / mobile | Status |
|---|---|---|---|
| Login, logout, sessions, throttling, fixation, open redirect, revocation | qa-auth (14), session-invalidation (10), staff-roles (29), security-regression (17) | all | PASS |
| Role × route matrix: 7 staff roles × 26 admin routes, plus student and anonymous | qa-rbac-matrix (16) | security | PASS |
| Server actions enforce authz: 49 Super-Admin forms replayed by 8 lower roles, DB snapshot unchanged, plus a positive control | qa-action-replay (10) | security | PASS |
| Program / group / object isolation | qa-rbac-matrix, program-isolation (15), student-profile (13), privacy-and-responsive (14), group-count (10) | security | PASS |
| Student dashboard, schedule, news | dashboard-schedule-news (10), qa-demo | happy / edge / mobile | PASS |
| Quiz create / edit / target / publish | quiz-question-guards (8), question-forms (8), program-isolation, qa-demo (Middle Captain) | all | PASS |
| Quiz taking + scoring: concurrency, tampering, deterministic score | qa-quiz-integrity (11), skillarena (22), quiz-experience (19), qa-demo | all | PASS (BUG-1 fixed) |
| Anti-cheat: false positives on refresh / back / nav; real switches counted | qa-anticheat (5), quiz-experience | all | PASS (BUG-6 fixed) |
| Leaderboard / ArenaPoints | skillarena, qa-quiz-integrity, staff-roles | happy / security | PASS |
| HootArena lifecycle, reconnect, concurrency, join edge cases, restart | hootarena (26), hootarena-reconnect (14), hootarena-concurrency (7), qa-hoot-join (6), qa-hoot-restart (2) | all | PASS |
| HootArena 70-player load | hoot-load (harness) | load | PASS |
| Socket abuse (malformed packets) | qa-socket-abuse (19) | security | PASS (BUG-2 hardened) |
| Staff notes / follow-ups | staff-roles, student-profile, qa-demo, qa-double-submit | all | PASS (BUG-4 fixed) |
| INCO: anonymity, program scope, SM reply round trip | inco (13), qa-demo, qa-rbac-matrix | all | PASS |
| Bug reports + uploads (type sniffing, cap, ownership) | admin-bugreports (26), admin-bug-reports-page (7) | all | PASS |
| Programs, subjects, groups, cohorts, staff management | staff-roles, group-count, admin-bugreports, qa-action-replay | all | PASS |
| Profiles: student and staff self-service | student-my-profile (6), student-profile, admin-bugreports | all | PASS |
| Dropdowns / popovers on every page × role | dropdowns (104) | interaction | PASS |
| Double-submit on create forms | qa-double-submit (6) | edge | PASS (BUG-4 fixed) |
| Responsive + themes + console: 726 page loads, 8 roles, 8 viewports, dark + light | qa-crawl | mobile / console | PASS (Chromium only) |
| Firefox / WebKit | none | cross-browser | BLOCKED (sandbox cannot download browsers) |
| DB outage → friendly error, no leak, recovery without restart | qa-db-outage (harness, stops local Postgres) | error handling | PASS |
| Malformed / unknown ids → 404, never 5xx (30 URLs) | qa-rbac-matrix | edge | PASS |
| Staff-facing timestamps in school time zone | school-time (unit) | edge | PASS (BUG-5 fixed) |

## 3. Bugs found and fixed

| ID | Sev | Area | Summary | Status |
|---|---|---|---|---|
| BUG-1 | P1 | Quiz start | A double-click or a second tab on "Enter Arena" raced `startOrGetAttempt` → P2002 → error page (3 of 6 concurrent requests). | FIXED `src/lib/quiz.ts` |
| BUG-6 | P1 | Anti-cheat | Refreshing a quiz question counted as a tab switch: 3 refreshes = 2 strikes, so a student could fail without ever leaving. | FIXED `src/components/TabSwitchMonitor.tsx` |
| BUG-4 | P2 | Forms | Double-clicking submit created duplicates (2 HootArena games, 2 identical staff notes). | FIXED: global `src/components/SubmitGuard.tsx` |
| BUG-5 | P2 | Staff pages | Note / follow-up / attempt / INCO timestamps were shown in UTC or the server's zone: 4 h off for Tbilisi, and "Today/Yesterday" flipped at 04:00. | FIXED `src/lib/time-ago.ts` + 10 pages |
| BUG-3 | P3 | Login / public forms | A NUL byte in the username (or a public join name/title) crashed the action with an error page (Postgres 22021). | FIXED: unauthenticated inputs |
| BUG-2 | P3 | Socket.IO | Malformed packets (null payload, missing ack) threw inside handlers → uncaughtException / unhandledRejection log noise. | FIXED: packet guard in `server.ts` |
| T-1..T-3 | test | e2e | Stale selectors: nav moved from `header` to the sidebar; the paginated student directory; a bare `text=4` matcher. | tests updated (intent kept) |

## 4. Known limitations / product decisions to confirm (not changed)
- A quiz set back to Closed / Draft while a student is mid-attempt can still be submitted. Grading uses the current questions.
- Clicking the browser's own UI (for example the address bar) blurs the page and counts as a departure. This is the existing anti-cheat design.
- NUL bytes posted to authenticated staff/student forms still produce a generic error page. This needs a crafted request, and nothing is stored.
- Firefox / Safari not tested here (BLOCKED). Recommend a manual pass on a real iPhone (Safari) and Firefox before the demo.
- Production `connection_limit=5` is the main concurrency ceiling (see the performance report). Raising it needs owner approval.

## 5. Next steps
- Manual iPhone Safari + Firefox spot-check of: login, a quiz, a HootArena join.
- Decide the two product questions in §4.
