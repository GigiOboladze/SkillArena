// GET -> Lecturer Quiz Report (PDF): the quiz's questions, options and
// correct answers. Authorization: src/lib/reports/data.ts (loadLecturerQuizReport).
import { loadLecturerQuizReport } from "@/lib/reports/data";
import { lecturerQuizFilename } from "@/lib/reports/filenames";
import { reportResponse } from "@/lib/reports/http";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: RouteContext<"/admin/quizzes/[id]/report">) {
  const { id } = await params;
  return reportResponse(
    () => loadLecturerQuizReport(id),
    (r) => lecturerQuizFilename(r.title),
  );
}
