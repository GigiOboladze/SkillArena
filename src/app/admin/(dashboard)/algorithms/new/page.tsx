import Link from "next/link";
import { notFound } from "next/navigation";
import { getAlgorithmsAdmin } from "@/lib/algorithms/access";
import { listPrograms, resolveAdminProgramScope } from "@/lib/programs";
import { listSubjectsWithGroups } from "@/lib/subjects";
import { createAlgorithm } from "../actions";
import { NewChallengeForm } from "./NewChallengeForm";
import "@/app/algorithms.css";

const ERRORS: Record<string, string> = {
  title: "Please enter a challenge title.",
  program: "Choose a program.",
  subjectRequired: "Choose a subject.",
  subject: "That subject isn't part of the chosen program.",
};

const CHECKLIST = ["Write a problem statement", "Add starter code (optional)", "Configure test cases", "Validate and publish"];

export default async function NewAlgorithmPage({ searchParams }: PageProps<"/admin/algorithms/new">) {
  const admin = await getAlgorithmsAdmin();
  if (!admin) notFound();
  const search = await searchParams;
  const programId = await resolveAdminProgramScope(admin, typeof search?.program === "string" ? search.program : undefined);
  if (!programId) return <p className="sa-al-muted">No programs exist yet - create one under Programs first.</p>;

  const programs = await listPrograms();
  const withSubjects = await Promise.all(
    programs.map(async (p) => ({
      id: p.id,
      name: p.name,
      subjects: (await listSubjectsWithGroups(p.id)).map((s) => ({ id: s.id, name: s.name })),
    }))
  );
  const error = typeof search?.error === "string" ? ERRORS[search.error] ?? null : null;

  return (
    <section className="sa-al-create">
      <div className="sa-al-create-decor" aria-hidden="true">
        <svg viewBox="0 0 600 900" preserveAspectRatio="none">
          <defs>
            <linearGradient id="sa-al-swoosh-a" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#7c5cff" stopOpacity="0" />
              <stop offset="0.55" stopColor="#7c5cff" stopOpacity="0.28" />
              <stop offset="1" stopColor="#a78bfa" stopOpacity="0.05" />
            </linearGradient>
          </defs>
          {/* top-right: a soft diagonal band */}
          <path d="M330 0 C 430 30, 520 90, 600 190 L 600 120 C 540 60, 470 20, 420 0 Z" fill="url(#sa-al-swoosh-a)" />
          {/* bottom-right: a broad curved wave with a thin highlight edge */}
          <path d="M600 600 C 470 640, 350 740, 290 900 L 600 900 Z" fill="url(#sa-al-swoosh-a)" opacity="0.7" />
          <path d="M600 610 C 470 650, 352 748, 292 900" fill="none" stroke="#a78bfa" strokeOpacity="0.4" strokeWidth="1.5" />
        </svg>
      </div>

      <nav className="sa-al-crumbs" aria-label="Breadcrumb">
        <Link href="/admin/algorithms">
          <CodeIcon />
          Algorithms
        </Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">Create challenge</span>
      </nav>

      <header className="sa-al-create-head">
        <h1>Create a challenge</h1>
        <p>Build a coding challenge for your students.</p>
      </header>

      <div className="sa-al-create-grid">
        <NewChallengeForm action={createAlgorithm} programs={withSubjects} defaultProgramId={programId} error={error} />

        <aside className="sa-al-create-aside" aria-label="About this challenge type">
          <div className="sa-al-create-art" aria-hidden="true">
            <svg className="sa-al-create-art-swoosh" viewBox="0 0 360 170" preserveAspectRatio="none">
              <defs>
                <linearGradient id="sa-al-swoosh-b" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" stopColor="#7c5cff" stopOpacity="0" />
                  <stop offset="0.6" stopColor="#7c5cff" stopOpacity="0.45" />
                  <stop offset="1" stopColor="#a78bfa" stopOpacity="0.2" />
                </linearGradient>
              </defs>
              <path d="M0 150 C 120 150, 230 90, 360 10 L 360 60 C 250 120, 140 165, 0 170 Z" fill="url(#sa-al-swoosh-b)" />
            </svg>
            <div className="sa-al-create-tile">
              <CodeIcon />
            </div>
          </div>
          <div className="sa-al-create-lang">
            <span className="sa-al-create-js">JS</span>
            <span>JavaScript</span>
          </div>
          <p className="sa-al-create-runtime">Node.js &middot; stdin/stdout</p>
          <hr />
          <ul className="sa-al-create-checks">
            {CHECKLIST.map((item) => (
              <li key={item}>
                <CheckIcon />
                {item}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </section>
  );
}

function CodeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="currentColor" />
      <path d="m7.5 12.3 3 3 6-6.3" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
