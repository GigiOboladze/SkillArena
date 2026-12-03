// GET -> Student Quiz Submission Report (PDF) for the signed-in student's own
// submitted attempt at this quiz. No attempt or student id is taken from the
// request - ownership comes from the session. Authorization:
// src/lib/reports/data.ts (loadStudentQuizReport).
import { loadStudentQuizReport } from "@/lib/reports/data";
import { studentQuizFilename } from "@/lib/reports/filenames";
import { reportResponse } from "@/lib/reports/http";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: RouteContext<"/quiz/[id]/report">) {
  const { id } = await params;
  return reportResponse(
    () => loadStudentQuizReport(id),
    (r) => studentQuizFilename(r.title, r.student),
  );
}
