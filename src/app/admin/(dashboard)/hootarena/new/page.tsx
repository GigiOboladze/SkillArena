import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getStaffWith } from "@/lib/staff-guard";
import { createHootGame } from "../actions";

const ERROR_MESSAGES: Record<string, string> = {
  title: "Please enter a title.",
};

const svg = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function IconGamepad({ className }: { className?: string }) {
  return (
    <svg {...svg} className={className}>
      <path d="M7 7h10a4.5 4.5 0 0 1 4.4 5.5l-1 4.3a2.4 2.4 0 0 1-4.1 1.1L14 15.5h-4l-2.3 2.4a2.4 2.4 0 0 1-4.1-1.1l-1-4.3A4.5 4.5 0 0 1 7 7Z" />
      <path d="M8 10v3M6.5 11.5h3M15.5 11h.01M17.5 12.5h.01" />
    </svg>
  );
}

function IconArrowLeft({ className }: { className?: string }) {
  return (
    <svg {...svg} className={className}>
      <path d="M19 12H5M11 18l-6-6 6-6" />
    </svg>
  );
}

function IconPlay({ className }: { className?: string }) {
  return (
    <svg {...svg} className={className}>
      <path d="M7 4.5v15l12.5-7.5L7 4.5Z" />
    </svg>
  );
}

function IconBolt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M13.5 2 4 13.5h6.5L9.5 22 20 9.5h-6.6L13.5 2Z" fill="currentColor" />
    </svg>
  );
}

function IconUsers({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden fill="currentColor">
      <circle cx="12" cy="7.5" r="3.5" />
      <circle cx="5" cy="9" r="2.5" opacity=".75" />
      <circle cx="19" cy="9" r="2.5" opacity=".75" />
      <path d="M5.5 20a6.5 6.5 0 0 1 13 0Z" />
      <path d="M0.5 19.5a4.5 4.5 0 0 1 6.3-4.1A8 8 0 0 0 4.4 19.5Zm23 0a4.5 4.5 0 0 0-6.3-4.1 8 8 0 0 1 2.4 4.1Z" opacity=".75" />
    </svg>
  );
}

function IconTrophy({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden fill="currentColor">
      <path d="M6 3h12v2h3v2.5a4.5 4.5 0 0 1-4.3 4.5A6 6 0 0 1 13 15.8V18h3.5v3h-9v-3H11v-2.2A6 6 0 0 1 7.3 12 4.5 4.5 0 0 1 3 7.5V5h3V3Zm0 4H5v.5a2.5 2.5 0 0 0 1.6 2.3A6 6 0 0 1 6 8V7Zm12 0v1a6 6 0 0 1-.6 1.8A2.5 2.5 0 0 0 19 7.5V7h-1Z" />
    </svg>
  );
}

const FEATURES = [
  { icon: IconBolt, tone: "hc-feat-gold", title: "Real-time", detail: "Live & interactive" },
  { icon: IconUsers, tone: "hc-feat-violet", title: "Quick Join", detail: "PIN or QR code" },
  { icon: IconTrophy, tone: "hc-feat-gold", title: "Engaging", detail: "Boosts participation" },
];

export default async function NewHootGamePage({
  searchParams,
}: PageProps<"/admin/hootarena/new">) {
  const admin = await getStaffWith("hoot.host");
  if (!admin) notFound();

  const search = await searchParams;
  const error = typeof search?.error === "string" ? ERROR_MESSAGES[search.error] ?? null : null;

  return (
    <div className="hc-page">
      <div className="hc-backdrop" aria-hidden>
        <span className="hc-swoosh hc-swoosh-1" />
        <span className="hc-swoosh hc-swoosh-2" />
        <span className="hc-glow" />
      </div>

      <div className="hc-content">
        <Link href="/admin/hootarena" className="hc-back">
          <IconArrowLeft className="h-4 w-4" />
          Back to HootArena
        </Link>

        <span className="hc-pill">
          <IconGamepad className="h-5 w-5" />
          HootArena
        </span>

        <h1 className="hc-title">
          Create a <span className="hc-title-accent">New Game</span>
        </h1>
        <p className="hc-lead">
          Set up a real-time quiz game for your students. Add a name, create questions, and share the Game PIN or QR
          code to let them join.
        </p>

        <form action={createHootGame} className="hc-card">
          <label htmlFor="hc-title-input" className="hc-label">
            <IconGamepad className="h-6 w-6 text-[#a78bfa]" />
            Game Title
          </label>
          <input
            id="hc-title-input"
            name="title"
            required
            maxLength={120}
            placeholder="Chapter 3 Review"
            className="hc-input"
            autoFocus
          />
          {error && <p className="hc-error">{error}</p>}
          <button type="submit" className="hc-submit">
            <IconPlay className="h-5 w-5" />
            Create Game
          </button>
        </form>

        <ul className="hc-feats">
          {FEATURES.map(({ icon: Icon, tone, title, detail }) => (
            <li key={title} className="hc-feat">
              <span className={`hc-feat-icon ${tone}`}>
                <Icon className="h-6 w-6" />
              </span>
              <span>
                <span className="hc-feat-title">{title}</span>
                <span className="hc-feat-detail">{detail}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="hc-art" aria-hidden>
        <Image src="/brand/hoot-create-hero.png" alt="" width={500} height={530} priority className="hc-art-img" />
      </div>
    </div>
  );
}
