// Creates the pre-seeded program-scoped admins that program-isolation / student-profile /
// dashboard-schedule-news expect (e2e-test-admin -> Front-end, e2e-net-admin -> Networks).
// LOCAL DATABASE ONLY - run after e2e/qa-seed.mjs.
import { prisma } from "./qa-lib.mjs";
import { hashPassword } from "../src/lib/password.ts";
for (const [username, pw, programId] of [["e2e-test-admin", "e2e-test-pass-123456", "program_frontend_dev"], ["e2e-net-admin", "e2e-net-pass-123456", "program_networks"]]) {
  const passwordHash = await hashPassword(pw);
  await prisma.user.upsert({ where: { username }, create: { username, passwordHash, role: "ADMIN", programId, firstName: "E2E", lastName: username }, update: { passwordHash, role: "ADMIN", programId, isActive: true, sessionVersion: { increment: 1 } } });
  console.log("ok", username);
}
await prisma.user.deleteMany({ where: { username: { startsWith: "e2e-sess-admin-" } } });
await prisma.$disconnect();
