// Disposable deterministic quiz fixture for QA suites.
import { prisma } from "./qa-lib.mjs";
import { hashPassword } from "../src/lib/password.ts";
export const QA_PW = "qa-pass-123456";
export async function makeQuizFixture(tag, { students = 1, questions = 3 } = {}) {
  const subject = await prisma.subject.findFirst({ where: { groups: { some: {} } }, include: { groups: { orderBy: { order: "asc" } }, program: true }, orderBy: { order: "asc" } });
  const group = subject.groups[0];
  const otherGroup = subject.groups[1];
  const hash = await hashPassword(QA_PW);
  const studs = [];
  for (let i = 0; i < students; i++) {
    studs.push(await prisma.user.create({ data: { username: `qa-${tag}-${i}`, firstName: `Qa${i}`, lastName: tag, passwordHash: hash, role: "STUDENT", programId: subject.programId, subjectGroups: { create: { subjectId: subject.id, groupId: group.id } } } }));
  }
  const outsider = otherGroup ? await prisma.user.create({ data: { username: `qa-${tag}-out`, firstName: "Out", lastName: tag, passwordHash: hash, role: "STUDENT", programId: subject.programId, subjectGroups: { create: { subjectId: subject.id, groupId: otherGroup.id } } } }) : null;
  const quiz = await prisma.homework.create({ data: { title: `QA quiz ${tag}`, mode: "QUIZ", status: "OPEN", joinCode: `QA${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase(), subjectId: subject.id, targetGroups: { create: { groupId: group.id } } } });
  const qs = [];
  for (let q = 0; q < questions; q++) {
    qs.push(await prisma.question.create({ data: { homeworkId: quiz.id, order: q, type: "MULTIPLE_CHOICE", text: `QA question ${q + 1}`, options: { create: [0, 1, 2, 3].map((o) => ({ text: `opt ${q + 1}.${o + 1}`, order: o, isCorrect: o === q % 4 })) } }, include: { options: { orderBy: { order: "asc" } } } }));
  }
  return { subject, group, students: studs, outsider, quiz, questions: qs };
}
export async function dropFixture(fx) {
  await prisma.homework.deleteMany({ where: { id: fx.quiz.id } });
  await prisma.user.deleteMany({ where: { id: { in: [...fx.students.map((s) => s.id), fx.outsider?.id].filter(Boolean) } } });
}
