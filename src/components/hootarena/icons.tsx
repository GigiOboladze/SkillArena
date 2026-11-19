// Small stroke icon set for the HootArena live screens (24x24, currentColor).
type P = { className?: string; size?: number };

const base = (size = 20) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  focusable: false,
});

export function IconGamepad({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M7 7h10a4.5 4.5 0 0 1 4.4 5.5l-1 4.3a2.4 2.4 0 0 1-4.1 1.1L14 15.5h-4l-2.3 2.4a2.4 2.4 0 0 1-4.1-1.1l-1-4.3A4.5 4.5 0 0 1 7 7Z" />
      <path d="M8 10v3M6.5 11.5h3M15.5 11h.01M17.5 12.5h.01" />
    </svg>
  );
}
export function IconUser({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}
export function IconUsers({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14a6.5 6.5 0 0 1 3.5 6" />
    </svg>
  );
}
export function IconPlay({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M7 4.5v15l12.5-7.5L7 4.5Z" />
    </svg>
  );
}
export function IconCopy({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h8" />
    </svg>
  );
}
export function IconLink({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </svg>
  );
}
export function IconExpand({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </svg>
  );
}
export function IconShrink({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
    </svg>
  );
}
export function IconExit({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
      <path d="M10 17l-5-5 5-5M5 12h11" />
    </svg>
  );
}
export function IconStop({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
    </svg>
  );
}
export function IconEye({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
export function IconArrowRight({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}
export function IconArrowLeft({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M19 12H5M11 18l-6-6 6-6" />
    </svg>
  );
}
export function IconCheck({ className, size }: P) {
  return (
    <svg {...base(size)} className={className} strokeWidth={2.6}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}
export function IconX({ className, size }: P) {
  return (
    <svg {...base(size)} className={className} strokeWidth={2.6}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
export function IconClock({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 2M9.5 2.5h5" />
    </svg>
  );
}
export function IconBars({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M5 20V12M12 20V5M19 20v-9" />
    </svg>
  );
}
export function IconTrophy({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" />
      <path d="M8 6H5v1.5A3.5 3.5 0 0 0 8.5 11M16 6h3v1.5a3.5 3.5 0 0 1-3.5 3.5M12 13v4M8.5 20h7M10 17h4" />
    </svg>
  );
}
export function IconQuestion({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" />
    </svg>
  );
}
export function IconCalendar({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  );
}
export function IconWifiOff({ className, size }: P) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 5-2.7M19 12.5a10 10 0 0 0-2.2-1.6M2 8.8a15 15 0 0 1 4.3-2.6M22 8.8A15 15 0 0 0 11 5M12 20h.01" />
    </svg>
  );
}
export function IconStar({ className, size }: P) {
  return (
    <svg {...base(size)} className={className} fill="currentColor" stroke="none">
      <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9L12 2.5Z" />
    </svg>
  );
}

/** Filled crown - podium and winner spotlight. */
export function Crown({ className, size = 40 }: P) {
  return (
    <svg width={size} height={size * 0.75} viewBox="0 0 64 48" className={className} aria-hidden focusable={false}>
      <path
        d="M6 16l13 11 13-21 13 21 13-11-5 26H11L6 16Z"
        fill="currentColor"
        stroke="rgba(0,0,0,.25)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <rect x="11" y="40" width="42" height="6" rx="2" fill="currentColor" />
      <circle cx="6" cy="15" r="3.5" fill="currentColor" />
      <circle cx="32" cy="5" r="3.5" fill="currentColor" />
      <circle cx="58" cy="15" r="3.5" fill="currentColor" />
      <path d="M32 24l4 5-4 5-4-5 4-5Z" fill="#a855f7" />
    </svg>
  );
}

/** Laurel branch, mirrored for the right side. */
export function Laurel({ className, flip = false, size = 72 }: P & { flip?: boolean }) {
  return (
    <svg
      width={size * 0.55}
      height={size}
      viewBox="0 0 44 80"
      className={className}
      aria-hidden
      focusable={false}
      style={flip ? { transform: "scaleX(-1)" } : undefined}
    >
      <path d="M34 76C14 66 6 46 12 6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      {[12, 22, 32, 42, 52, 62].map((y, i) => (
        <g key={y}>
          <ellipse cx={i < 3 ? 8 + i : 10 + i * 1.8} cy={y} rx="7" ry="3.2" transform={`rotate(-40 ${i < 3 ? 8 + i : 10 + i * 1.8} ${y})`} fill="currentColor" />
          <ellipse cx={i < 3 ? 17 + i * 1.5 : 21 + i * 2} cy={y + 4} rx="7" ry="3.2" transform={`rotate(35 ${i < 3 ? 17 + i * 1.5 : 21 + i * 2} ${y + 4})`} fill="currentColor" opacity=".85" />
        </g>
      ))}
    </svg>
  );
}
