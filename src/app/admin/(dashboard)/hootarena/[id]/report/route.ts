// GET -> Lecturer HootArena Session Report (PDF) for one finished game
// (= one session): questions, options, correct answers, per-question success
// rate. Authorization: src/lib/reports/data.ts (loadLecturerHootReport).
import { loadLecturerHootReport } from "@/lib/reports/data";
import { lecturerHootFilename } from "@/lib/reports/filenames";
import { reportResponse } from "@/lib/reports/http";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: RouteContext<"/admin/hootarena/[id]/report">) {
  const { id } = await params;
  return reportResponse(
    () => loadLecturerHootReport(id),
    (r) => lecturerHootFilename(r.title, r.session.completedAt),
  );
}
