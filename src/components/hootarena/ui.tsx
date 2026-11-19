import "@/app/hootarena.css";
import type { CSSProperties, ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { Crown, IconGamepad, IconStar } from "./icons";

/** Stable hue per nickname so a player keeps the same avatar colour on every screen. */
export function nameHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return 230 + (h % 110); // 230-340: blues -> violets -> magentas, on-brand
}

export function initials(name: string): string {
  const parts = name.trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

export function Avatar({ name, className = "", style }: { name: string; className?: string; style?: CSSProperties }) {
  return (
    <span className={`ha-avatar ${className}`} style={{ ["--ha-hue" as string]: nameHue(name), ...style }} aria-hidden>
      {initials(name)}
    </span>
  );
}

/**
 * Full-viewport stage shared by every live HootArena screen: arena backdrop,
 * a slim top bar (SkillArena logo, HootArena mark, optional LIVE pill and
 * right-hand actions) and a body that fills the rest of the viewport.
 */
export function HootStage({
  children,
  live = false,
  right,
  center,
  bodyClassName = "",
  as: Tag = "main",
  decor = true,
  present = false,
}: {
  children: ReactNode;
  live?: boolean;
  right?: ReactNode;
  center?: ReactNode;
  bodyClassName?: string;
  as?: "main" | "div";
  decor?: boolean;
  /** Host presentation mode: pinned full-viewport, admin navigation hidden. */
  present?: boolean;
}) {
  return (
    <Tag className={`ha ${present ? "ha-present" : ""}`}>
      <div className="ha-bg" aria-hidden>
        {decor && (
          <>
            <span className="ha-beam ha-beam-l" />
            <span className="ha-beam ha-beam-r" />
            <span className="ha-floor" />
          </>
        )}
      </div>
      <header className="ha-top">
        <div className="ha-top-brand">
          <span className="ha-show-sm">
            <Logo size={26} priority />
          </span>
          <span className="ha-hide-sm">
            <Logo size={34} priority />
          </span>
          <span className="ha-top-divider" aria-hidden />
          <span className="ha-top-hoot ha-hide-sm">
            <IconGamepad size={24} />
            HootArena
          </span>
          {live && <span className="ha-live">LIVE</span>}
        </div>
        <div className="ha-top-spacer">{center}</div>
        {right && <div className="ha-top-actions">{right}</div>}
      </header>
      <div className={`ha-body ${bodyClassName}`}>{children}</div>
    </Tag>
  );
}

export function HootPill({ children }: { children?: ReactNode }) {
  return (
    <span className="ha-pill">
      <IconGamepad size={20} />
      {children ?? "HootArena"}
    </span>
  );
}

/** Countdown ring. Purely presentational - the caller owns the clock. */
export function TimerRing({ timeLeft, total, size = 160, stroke = 10 }: { timeLeft: number; total: number; size?: number | string; stroke?: number }) {
  const r = 50 - stroke / 2;
  const c = 2 * Math.PI * r;
  const frac = total > 0 ? Math.max(0, Math.min(1, timeLeft / total)) : 0;
  const low = timeLeft <= 5;
  return (
    <div
      className={`ha-timer ${low ? "ha-timer-low" : ""}`}
      style={{ width: size, height: size }}
      role="timer"
      aria-label={`${timeLeft} seconds left`}
    >
      <svg viewBox="0 0 100 100" aria-hidden>
        <defs>
          <linearGradient id="ha-timer-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#c084fc" />
            <stop offset="1" stopColor="#6d3cf5" />
          </linearGradient>
        </defs>
        <circle className="ha-timer-track" cx="50" cy="50" r={r} fill="none" strokeWidth={stroke} />
        <circle
          className="ha-timer-fill"
          cx="50"
          cy="50"
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
        />
      </svg>
      <span className="ha-timer-value" style={{ fontSize: `calc(${typeof size === "number" ? `${size}px` : size} * 0.3)` }}>
        {timeLeft}s
      </span>
    </div>
  );
}

export function QuestionProgress({ index, total }: { index: number; total: number }) {
  return (
    <div className="ha-progress" aria-hidden>
      {Array.from({ length: Math.min(total, 30) }, (_, i) => (
        <span key={i} className={i <= index ? "on" : ""} />
      ))}
    </div>
  );
}

export type PodiumEntry = { key: string; name: string; score: number; badge?: ReactNode };

/**
 * Top-three podium. Visual order is 2-1-3 (winner in the middle) when there
 * are three players; one or two players get a centred 1 or 1-2 layout, so a
 * small game never shows empty pedestals.
 */
export function Podium({ entries, highlightKey }: { entries: PodiumEntry[]; highlightKey?: string }) {
  const top = entries.slice(0, 3);
  if (top.length === 0) return null;
  const order = top.length === 3 ? [1, 0, 2] : top.length === 2 ? [1, 0] : [0];
  return (
    <ol className="ha-podium" style={{ ["--ha-podium-n" as string]: top.length, maxWidth: top.length === 1 ? "18rem" : top.length === 2 ? "34rem" : undefined }}>
      {order.map((i) => {
        const e = top[i];
        const rank = i + 1;
        return (
          <li key={e.key} className="ha-podium-slot" data-rank={rank} aria-label={`Rank ${rank}: ${e.name}, ${e.score} points`}>
            <span className="ha-podium-crown">
              <Crown size={rank === 1 ? 52 : 36} />
            </span>
            <span className="ha-podium-avatar" style={{ ["--ha-hue" as string]: nameHue(e.name) }}>
              {initials(e.name)}
              <span className="ha-podium-rank">{rank}</span>
            </span>
            <span className="ha-podium-name" title={e.name}>
              {e.name}
              {highlightKey === e.key && <span className="ha-muted"> (You)</span>}
            </span>
            <span className="ha-podium-score">
              <span style={{ color: "var(--ha-gold)", display: "inline-flex" }}>
                <IconStar size={18} />
              </span>
              {e.score.toLocaleString()}
            </span>
            {e.badge}
            <span className="ha-podium-block" aria-hidden>
              {rank}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Lightweight CSS confetti - fixed pseudo-random layout, so SSR and client agree. Hidden under reduced motion. */
export function Confetti({ count = 28 }: { count?: number }) {
  const colors = ["#f5c24c", "#a855f7", "#8b5cf6", "#c4b5fd", "#ffde85", "#e879f9"];
  return (
    <div className="ha-confetti" aria-hidden>
      {Array.from({ length: count }, (_, i) => {
        const left = (i * 37) % 100;
        const delay = ((i * 53) % 50) / 10;
        const dur = 4.5 + ((i * 17) % 30) / 10;
        const drift = ((i * 29) % 120) - 60;
        return (
          <i
            key={i}
            style={{
              left: `${left}%`,
              background: colors[i % colors.length],
              animationDelay: `${delay}s`,
              animationDuration: `${dur}s`,
              ["--ha-drift" as string]: `${drift}px`,
              transform: `rotate(${i * 23}deg)`,
              width: i % 3 === 0 ? "0.4rem" : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

/** Decorative arena art for wide screens: a glowing pedestal with a crown and a question tile. Pure SVG, no images. */
export function ArenaArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 380" className={`ha-float ${className}`} aria-hidden focusable={false} style={{ width: "min(100%, 24rem)", height: "auto" }}>
      <defs>
        <linearGradient id="ha-art-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7c4dff" />
          <stop offset="1" stopColor="#3b1a8f" />
        </linearGradient>
        <linearGradient id="ha-art-ped" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a1856" />
          <stop offset="1" stopColor="#120a26" />
        </linearGradient>
        <radialGradient id="ha-art-glow" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#a855f7" stopOpacity=".55" />
          <stop offset="1" stopColor="#a855f7" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ha-art-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe08a" />
          <stop offset="1" stopColor="#d99a0b" />
        </linearGradient>
      </defs>
      <ellipse cx="180" cy="300" rx="170" ry="60" fill="url(#ha-art-glow)" />
      {/* pedestal */}
      <ellipse cx="180" cy="318" rx="120" ry="24" fill="#0d0720" />
      <path d="M60 296v20c0 13 54 24 120 24s120-11 120-24v-20" fill="url(#ha-art-ped)" />
      <ellipse cx="180" cy="296" rx="120" ry="24" fill="#1d1040" stroke="#a855f7" strokeWidth="3" />
      <ellipse cx="180" cy="296" rx="92" ry="16" fill="none" stroke="#e9d5ff" strokeOpacity=".7" strokeWidth="2" />
      {/* orbit */}
      <ellipse cx="180" cy="170" rx="150" ry="46" fill="none" stroke="url(#ha-art-gold)" strokeWidth="3" strokeOpacity=".85" transform="rotate(-12 180 170)" />
      {/* stacked tiles */}
      <g transform="rotate(10 210 170)">
        <rect x="170" y="110" width="110" height="110" rx="22" fill="#2a1660" stroke="#7c4dff" strokeOpacity=".5" />
        <rect x="150" y="104" width="110" height="110" rx="22" fill="#331b78" stroke="#8b5cf6" strokeOpacity=".6" />
      </g>
      <g transform="rotate(-8 160 170)">
        <rect x="100" y="110" width="120" height="120" rx="26" fill="url(#ha-art-tile)" stroke="#c4b5fd" strokeOpacity=".7" strokeWidth="2" />
        <text x="160" y="198" textAnchor="middle" fontSize="84" fontWeight="900" fill="#d8b4fe" fontFamily="system-ui, sans-serif">
          ?
        </text>
      </g>
      {/* crown */}
      <g transform="translate(150 28) rotate(8)">
        <path d="M6 30l20 16 20-32 20 32 20-16-8 40H14L6 30Z" fill="url(#ha-art-gold)" stroke="#8a5a00" strokeOpacity=".4" />
        <rect x="14" y="66" width="64" height="9" rx="3" fill="#f5c24c" />
        <path d="M46 40l6 8-6 8-6-8 6-8Z" fill="#a855f7" />
      </g>
      <path d="M300 70l5 13 13 5-13 5-5 13-5-13-13-5 13-5 5-13Z" fill="#f5c24c" />
      <path d="M58 120l3 8 8 3-8 3-3 8-3-8-8-3 8-3 3-8Z" fill="#c4b5fd" opacity=".8" />
    </svg>
  );
}
