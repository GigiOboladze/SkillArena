# Algorithms (coding challenges)

A plain-language guide to the Algorithms feature: what it does, how each part
works, and how to run, deploy and test it.

---

## 1. What was implemented

- **Super Admin authoring** (`/admin/algorithms`). Only the Super Admin can do
  any of this:
  - create, edit, preview, publish/unpublish, archive/restore challenges;
  - delete a challenge, but only while nobody has submitted to it;
  - write the problem statement (title, description, input/output format,
    constraints, difficulty, limits);
  - write JavaScript starter code and a reference solution;
  - add public and hidden test cases (reorder them, enable or disable them, add
    notes);
  - **validate** the challenge: the structure is checked and the reference
    solution actually runs against every case in the sandbox;
  - target a program, subject and groups;
  - inspect every student submission, including hidden-case results.
- **Revisions.** A published challenge is frozen. To change it, the admin
  starts *revision N+1*, edits it, validates it and publishes it. Old
  submissions keep pointing at the revision they were graded against, so
  history stays true.
- **Student module** (`/dashboard/algorithms`):
  - a list of the challenges assigned to them, with filters for subject,
    difficulty, progress and search;
  - a workspace with a VS Code-style editor (Monaco), or a simple text editor on
    phones;
  - **Run** checks the public tests only and isn't recorded;
  - **Submit** grades against every test, public and hidden, and is recorded;
  - autosaved drafts and a submission history.
- **Secure execution** through a separate **sandbox runner** (`runner/`) that
  runs each test case in its own locked-down Docker container. It never runs
  inside the SkillArena process.
- **No ArenaPoints** are awarded for algorithms, by design.

## 2. New files

| Path | What it is |
|---|---|
| `prisma/migrations/20261122090000_algorithms/migration.sql` | creates the new tables (additive only) |
| `src/lib/algorithms/constants.ts` | limits, labels, default starter code (safe for the browser) |
| `src/lib/algorithms/compare.ts` | how program output is compared with the expected output |
| `src/lib/algorithms/grading.ts` | turns runner results into verdicts and an overall status |
| `src/lib/algorithms/rules.ts` | the "can this be published?" checklist |
| `src/lib/algorithms/runner.ts` | talks to the sandbox runner (server only) |
| `src/lib/algorithms/judge.ts` | grades submissions, limits concurrency, recovers stuck ones |
| `src/lib/algorithms/access.ts` | who may see which challenge; safe data loading for students |
| `src/lib/algorithms/authoring.ts` | revisions and reference-solution validation |
| `src/app/admin/(dashboard)/algorithms/**` | admin list, create, editor, preview, submissions pages + `actions.ts` |
| `src/app/dashboard/algorithms/**` | student list, challenge page, `Workspace.tsx`, `actions.ts` |
| `src/components/algorithms/**` | editor, badges, problem statement, safe text renderer, admin form pieces |
| `src/app/algorithms.css` | styles for the whole feature (`sa-al-*` classes) |
| `scripts/copy-monaco.mjs` | copies the editor's files into `public/monaco` at build time |
| `runner/server.mjs`, `runner/sandbox/*`, `runner/README.md` | the sandbox runner and its setup guide |
| `e2e/algorithms-unit.mjs`, `e2e/algorithms-runner.mjs`, `e2e/algorithms.mjs` | tests |

## 3. Existing files changed

| Path | Change |
|---|---|
| `prisma/schema.prisma` | new enums and models, plus back-relations on User/Program/Subject/Group |
| `src/lib/authz.ts` | new capability `algorithms.manage`, Super Admin only |
| `src/app/admin/(dashboard)/layout.tsx` | "Algorithms" in the admin sidebar (only for that capability) |
| `src/app/dashboard/layout.tsx` | "Algorithms" in the student navigation |
| `src/components/student/AppSidebar.tsx`, `Icons.tsx` | a `code` icon |
| `package.json` / `package-lock.json` | `monaco-editor`, `@monaco-editor/react`, a `prebuild` script, test scripts |
| `.gitignore` | ignores the generated `public/monaco/` |
| `e2e/run-all.mjs` | runs the algorithms suites |

## 4. Database models

All tables are new; nothing existing was changed.

- **AlgorithmChallenge**: the challenge itself. Holds its status
  (DRAFT/PUBLISHED/ARCHIVED), program, subject, author and
  `publishedRevisionId` (the revision students see).
- **AlgorithmRevision**: one version of the content: statement, difficulty,
  starter code, reference solution, time and memory limits, and whether it is
  `frozen` / `validatedAt` / `publishedAt`. Numbered 1, 2, 3… per challenge.
- **AlgorithmTestCase**: belongs to a revision. Stores the input, expected
  output, `isHidden`, `isEnabled`, order, explanation (shown to students for
  public cases) and an admin-only note.
- **AlgorithmTargetGroup**: which groups the challenge is assigned to.
- **AlgorithmSubmission**: one official attempt. Stores the code, status, how
  many cases passed, timing, and an `idempotencyKey` so a double click doesn't
  create two.
- **AlgorithmSubmissionResult**: one row per test case of a submission, with
  its verdict, time, and the program's (clipped) output.
- **AlgorithmDraft**: the student's autosaved code per challenge.

## 5. How the student editor works

`src/components/algorithms/CodeEditor.tsx`:

1. On a desktop-sized screen with a mouse, it loads **Monaco**, the editor
   inside VS Code. It is self-hosted: `scripts/copy-monaco.mjs` copies Monaco
   into `public/monaco/vs` during `npm run build`, so no CDN is involved.
2. On phones and touch screens (or if Monaco fails to load within 12 seconds),
   it shows a plain monospace text area where Tab inserts two spaces. Students
   can still solve problems on a phone.
3. It follows the light/dark theme of the app.

`Workspace.tsx` wraps it:
- **Autosave**: 1.2 seconds after you stop typing, the code is saved as a
  draft. Each save carries an increasing number (`clientSeq`), and the server
  keeps only the newest. That way an older save arriving late can't overwrite
  newer code.
- **Reset** brings back the starter code (after confirming).
- The browser warns before you leave with unsaved changes.
- On phones the screen is split into three tabs: Problem / Code / Results.

## 6. How Run Code works

`runAlgorithmCode` in `src/app/dashboard/algorithms/actions.ts`:

1. Checks the student is logged in and allowed to see this challenge.
2. Checks the code size (max 64 KB) and a rate limit (12 runs per minute).
3. Loads **only the public, enabled** test cases of the published revision.
4. Sends the code plus those inputs to the runner, then grades each result.
5. Returns per-case results: input, expected, your output, error text and
   verdict. **Nothing is saved**, so Run is a free practice check.

## 7. How Submit works

`submitAlgorithmCode`:

1. Same access and size checks; a rate limit of 6 per minute.
2. The browser makes a random `idempotencyKey` for each click. If the same key
   arrives twice (double click, network retry), the server returns the first
   submission instead of grading twice. A database unique constraint guarantees
   this even when the two requests arrive at the same moment.
3. A submission row is created as QUEUED, and `gradeSubmission` runs:
   - it *claims* the submission by switching QUEUED to RUNNING in one database
     update. Only one grader can win that, so a submission is never graded
     twice;
   - it runs every enabled case (public + hidden) of **that submission's
     revision**;
   - it saves every case result and the final status in one transaction.
4. If the runner is down or busy, the submission becomes **INTERNAL_ERROR**
   with the message "this attempt doesn't count". It is never marked Wrong
   Answer for a problem that isn't the student's fault.
5. If the server restarts mid-grading, any submission stuck in QUEUED/RUNNING
   for more than 3 minutes is turned into INTERNAL_ERROR the next time
   submissions are loaded (`recoverStaleSubmissions`).

## 8. How test cases are checked

The runner only *runs* code. The app compares the output in
`src/lib/algorithms/compare.ts` and `grading.ts`.

**Output comparison** (`outputsMatch`):
- Windows line endings (`\r\n`) count as `\n`.
- Spaces at the end of each line are ignored.
- Empty lines at the very end are ignored.
- Everything else must match exactly, including letter case and spaces inside
  a line.

**Verdict for one case** (`verdictFor`). Here is that code, line by line:

```ts
switch (result.status) {
  case "internal":     return "INTERNAL_ERROR";        // the runner itself failed - not the student's fault
  case "timeout":      return "TIME_LIMIT_EXCEEDED";   // killed after the time limit
  case "memory":       return "MEMORY_LIMIT_EXCEEDED"; // killed for using too much memory
  case "output_limit": return "OUTPUT_LIMIT_EXCEEDED"; // printed too much
  case "exited":
    if (result.exitCode !== 0) return "RUNTIME_ERROR"; // crashed (exception, syntax error...)
    return outputsMatch(result.stdout, expectedOutput) ? "PASSED" : "WRONG_ANSWER";
}
```

**Overall status** (`aggregateStatus`):
- Any INTERNAL_ERROR gives **Internal error**: the attempt doesn't count.
- All passed gives **Accepted**.
- Some passed gives **Partially passed**.
- None passed gives the first failing case's verdict (e.g. *Wrong answer*).

The student's progress on a challenge is *Solved* once any submission is
Accepted, *Partial* if one partially passed, *Attempted* if they've submitted
at all, and otherwise *Not started*.

## 9. How hidden cases stay hidden

Hidden data is protected at the point where it is read from the database, not
just in the UI:

- `getStudentChallenge` (`access.ts`) asks the database only for test cases
  `where: { isEnabled: true, isHidden: false }`. Hidden cases and the
  reference solution are **never selected**, so they cannot end up in the page
  HTML or in the data React sends to the browser. Students get only a *count*
  of total cases.
- When a student views a submission, `loadOwnSubmission` turns every hidden
  case into just `{ ordinal, isHidden: true, verdict }`. The input, expected
  output and even the student's own output for that case are dropped before
  anything leaves the server.
- **Run** only ever sends public inputs to the runner.
- The **runner never receives expected outputs**: grading happens in the app.
- Every student action re-checks that the challenge is published and assigned
  to them. A student can only load their *own* submissions; any other id
  answers "not found".
- The e2e test checks the full page HTML for a distinctive hidden value and
  fails if it appears anywhere.

## 10. How the sandbox works

See `runner/README.md` for the full table. In short, each test case runs in a
**brand-new container under gVisor**. gVisor is a sandbox that gives the
container its own kernel, so student code never talks to the real host kernel.
Plain Docker on its own is **not accepted**: the runner refuses to start unless
its self-test proves the sandbox kernel differs from the host's, and it checks
the runtime again on every run. Each sandbox:
- has **no network** (no interface but loopback);
- has a **read-only** filesystem (only a tiny temporary folder is writable);
- runs as the unprivileged `nobody` user with no Linux capabilities;
- has hard **memory**, **process count**, **CPU** and **file-size** limits;
- is killed when the **time limit** passes;
- has its output cut at a size limit;
- is deleted right after the run.

The runner is a separate program on a separate machine. It authenticates every
request with a secret token and limits how many containers run at once. Before
accepting any work it runs a **self-test**, and refuses to start if the
isolation isn't really in place. The SkillArena app never uses `eval`, `vm` or
`child_process` to run student code.

## 11. How it fits with Railway

- The **web app stays on Railway** exactly as before.
- The **database migration runs automatically** when Railway starts the new
  version (`npm start` → `prestart` → `scripts/migrate-on-start.mjs` →
  `prisma migrate deploy`). The migration only adds new tables, so existing
  data is untouched.
- The **runner can't run on Railway**. Railway services can't start containers
  or use gVisor (no privileged containers, Docker socket or nested
  virtualization). Railway *Sandboxes* are isolated VMs, but they always have
  outbound internet, so on their own they don't meet the no-network rule. The
  runner goes on a small Ubuntu VPS (see `runner/README.md`, Option B).
- Until `ALGO_RUNNER_URL` and `ALGO_RUNNER_TOKEN` are set on Railway, execution
  is **off**: students see "code execution isn't available right now", and
  admins see a notice and can't publish (validation needs the runner).

## 12. Environment variables

On **Railway** (the web app):

| Variable | Required | Meaning |
|---|---|---|
| `ALGO_RUNNER_URL` | to enable execution | e.g. `https://runner.yourdomain.com` (must be https unless localhost) |
| `ALGO_RUNNER_TOKEN` | to enable execution | the runner's secret, at least 24 characters |
| `ALGO_RUNNER_ALLOW_HTTP` | no | `1` allows a non-https runner URL (local testing only) |
| `ALGO_MAX_CONCURRENT_JOBS` | no (3) | grading batches in flight per app instance |
| `ALGO_MAX_QUEUED_JOBS` | no (30) | batches waiting before students get "busy, try again" |

On the **runner**: see the table in `runner/README.md` (`RUNNER_TOKEN` or
`RUNNER_TOKEN_FILE` is the only required one).

On **your PC** you set nothing by hand: `start-local-windows.cmd` passes
`ALGO_RUNNER_URL` and `ALGO_RUNNER_TOKEN` to the website when the runner is set
up. The token stays in `runner\.runner-token`, which is gitignored, and `.env`
is never touched.

## 13. Running everything locally

On Windows:

1. **Once:** double-click `setup-code-runner.cmd`. It installs WSL 2 + Ubuntu
   24.04 if needed (administrator permission, maybe one restart), then Docker +
   gVisor inside Ubuntu, and proves a gVisor sandbox works.
2. **Every time:** double-click `start-local-windows.cmd`. It starts the
   database, the code runner (window "SkillArena CODE RUNNER") and the website,
   and connects them.

On Linux/macOS-with-a-Linux-VM: `sudo bash runner/setup-linux.sh` once, then
`bash runner/start-runner.sh`, and start the app with
`ALGO_RUNNER_URL=http://127.0.0.1:8088 ALGO_RUNNER_TOKEN=$(cat runner/.runner-token)`.

Without the runner everything still works, except Validate / Run / Submit,
which show the "not available" message.

## 14. Deploying safely

1. Push the code to GitHub as usual and deploy from Railway. The migration is
   additive and runs by itself, and the rest of the site is unaffected.
2. Algorithms appears in the menus straight away, but execution stays off.
   Students see an empty list until you publish something, and you can't
   publish without a runner.
3. Set up the runner on a VPS (`runner/README.md`, Option B) with HTTPS, and
   check `https://…/health` returns `{"ok":true,"ready":true,"isolation":"gvisor"}`.
4. Run the runner test suites against it (`e2e/algorithms-runner.mjs` and
   `npm run test:algorithms:grading`, see below). All checks should pass.
5. Add `ALGO_RUNNER_URL` and `ALGO_RUNNER_TOKEN` on Railway; it redeploys.
6. Create and validate one test challenge, target a test group, and try it as a
   test student before announcing it.

To switch execution off in an emergency, delete `ALGO_RUNNER_TOKEN` on
Railway, or stop the runner. Students then get the friendly message, and any
attempt in progress becomes "Internal error, doesn't count".

## 15. Creating your first algorithm

1. Log in as Super Admin, then go to **Algorithms → New challenge**.
2. Enter a title, difficulty and program, then click Create. You land on the
   editor.
3. **Statement**: write the description, input format, output format and
   constraints. Simple formatting works: blank lines, `- lists`, `` `code` ``
   and fenced code blocks.
4. **Targeting**: pick the subject and tick the groups who should get it.
5. **Code**:
   - The *starter code* is what students begin with.
   - The *reference solution* is your correct answer. Students never see it.
   - Programs read input from **stdin** and print the answer with
     `console.log`, for example:
     ```js
     const input = require("fs").readFileSync(0, "utf8").trim();
     const n = Number(input);
     console.log(n % 2 === 0 ? "even" : "odd");
     ```
6. **Test cases**: add at least one **public** case (students see it and can
   Run against it) and at least one **hidden** case (used only on Submit).
   The expected output must be exactly what a correct program prints.
7. Click **Validate**. It checks the publish rules and runs your reference
   solution against every case. Fix anything it reports.
8. Click **Preview** to see the student view, then **Publish**.
9. To change it later, click **Edit (start revision 2)**, edit, validate and
   publish again.

## 16. Testing the complete flow

```bash
npm run test:algorithms                  # 45 pure checks: comparison, verdicts, publish rules
ALGO_RUNNER_URL=… ALGO_RUNNER_TOKEN=… npm run test:algorithms:runner   # 19 sandbox checks (incl. "runs under gVisor")
ALGO_RUNNER_URL=… ALGO_RUNNER_TOKEN=… npm run test:algorithms:grading  # 10 real programs through the app's grader
npm run test:algorithms:e2e              # 27 browser checks through the real UI
npm run test:all                         # the whole regression, algorithms included
```

The e2e suite (local database only) logs in as the Super Admin and creates a
challenge through the UI, then checks that:
- a broken reference solution blocks publishing;
- a correct one publishes;
- an out-of-scope student and a student in another program can't see it or
  call its actions;
- Run grades public cases only;
- Submit grades everything, with hidden data absent from the HTML;
- double submit creates one row;
- drafts survive a reload;
- revisions keep old submissions intact;
- a runner outage gives "Internal error" (never "Wrong answer");
- no ArenaPoints are awarded;
- 8 students submitting at once are all graded correctly.

The student sessions run in the phone layout, so the mobile workspace is
exercised too.

## 17. Known limitations

- **JavaScript (Node 22) only.** The schema has a language field so others can
  be added later.
- **Needs a separate Linux host with Docker + gVisor** (a small VPS in
  production, WSL 2 on a Windows PC). Until one is connected, execution is off.
- Grading is **synchronous**: the student waits a few seconds on Submit.
  Bounded queues protect the server, but a very large class submitting at the
  same moment will see "busy, try again".
- Rate limits and the grading queue are **per app instance, in memory** (same
  as the rest of SkillArena, which runs as a single instance).
- The gVisor shipped by Ubuntu 24.04 is the 2023-08 release (with Ubuntu's
  security updates). gVisor's own repository has newer builds;
  `setup-linux.sh` uses it automatically on releases without the package.
- Output comparison is exact apart from trailing whitespace and line endings.
  There is no floating-point tolerance and no "any valid answer" checker yet.
- Each test case starts a fresh gVisor sandbox. That takes about 2–3 s
  per case with the `ptrace` fallback (measured), and less with gVisor's
  normal `systrap` mode. A challenge with many cases takes a while to grade, so keep cases
  to the ones that matter (5–15 is typical).

## 18. Future improvements

- More languages (Python, C++, Java) as extra sandbox images.
- A background queue (e.g. a worker plus Postgres `SKIP LOCKED`), so Submit
  returns instantly and grading continues even if the browser closes.
- Custom checkers (float tolerance, multiple correct answers).
- Run all cases in one container per submission to speed up grading.
- Class-level analytics: solve rates per challenge and common failing cases.
- Plagiarism similarity hints between submissions.
- Optional ArenaPoints or badges for solving, if you decide you want them.
