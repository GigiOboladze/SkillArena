// GET -> Student HootArena Submission Report (PDF) for the signed-in student's
// own participation in one finished game. Ownership comes from the session
// (HootPlayer.userId), never from the request. Authorization:
// src/lib/reports/data.ts (loadStudentHootReport).
import { loadStudentHootReport } from "@/lib/reports/data";
import { studentHootFilename } from "@/lib/reports/filenames";
import { reportResponse } from "@/lib/reports/http";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: RouteContext<"/dashboard/hootarena/[id]/report">) {
  const { id } = await params;
  return reportResponse(
    () => loadStudentHootReport(id),
    (r) => studentHootFilename(r.title, r.student, r.sessionDate),
  );
}
