// Unit: staff-facing timestamps render in school time (Asia/Tbilisi) whatever
// the server's own zone is. Run under TZ=UTC to mimic a typical host:
//   TZ=UTC npx tsx e2e/school-time.mjs
import { schoolDate, schoolDateTime, schoolTime } from "../src/lib/time-ago.ts";
const cases = [
  [() => schoolDateTime(new Date("2026-11-19T06:15:00Z")), "2026-11-19 10:15"],
  [() => schoolDate(new Date("2026-11-18T21:30:00Z")), "2026-11-19"], // 01:30 next day in Tbilisi
  [() => schoolDate(new Date("2026-11-19T19:59:00Z")), "2026-11-19"],
  [() => schoolDate(new Date("2026-11-19T20:00:00Z")), "2026-11-20"],
  [() => schoolTime(new Date("2026-06-01T00:00:00Z")), "04:00"], // Georgia has no DST
];
let failed = 0;
for (const [fn, want] of cases) { const got = fn(); if (got !== want) { failed++; console.log(`FAIL: got ${got}, want ${want}`); } else console.log(`PASS: ${want}`); }
console.log(`\n${cases.length - failed}/${cases.length} checks passed`);
process.exit(failed ? 1 : 0);
