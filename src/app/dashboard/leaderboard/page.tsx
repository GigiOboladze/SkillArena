import { redirect } from "next/navigation";
import { getCurrentStudent } from "@/lib/session";
import { getCumulativeLeaderboard } from "@/lib/quiz";
import { LeaderboardView } from "@/components/student/LeaderboardView";
import { getEquippedPetRecord } from "@/lib/arenapets/economy";

export default async function StudentLeaderboardPage() {
  const student = await getCurrentStudent();
  if (!student) redirect("/login");
  if (!student.programId) redirect("/dashboard");

  const entries = await getCumulativeLeaderboard(student.programId);
  // One extra query for every equipped companion on the board (cosmetic only).
  const pets = await getEquippedPetRecord(entries.map((e) => e.studentId));

  return <LeaderboardView entries={entries} currentStudentId={student.id} pets={pets} />;
}
