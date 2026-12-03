import "server-only";
// The one place a report request becomes an HTTP response, for all four
// download routes: authorize + load -> render -> stream bytes back.
//
// - Success: application/pdf, attachment with a sanitized filename,
//   `Cache-Control: private, no-store` (a report is a private document: no
//   shared cache, CDN or browser cache may keep or re-serve it).
// - Failure: a short plain-text message with the real status code - never an
//   HTML page and never anything labelled as a PDF, so the download button
//   can tell success from failure and nobody saves an error page as a ".pdf".
// - Rendering happens only here, on request; nothing is pre-generated or
//   stored, and nothing in the request body or query is read.
import { checkRateLimit } from "@/lib/rate-limit";
import { getCurrentStaff, getCurrentStudent } from "@/lib/session";
import { contentDisposition, type ReportFilename } from "./filenames";
import type { ReportResult } from "./data";
import type { AnyReport } from "./types";
import { renderReportPdf } from "./pdf/templates";

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie",
} as const;

function textResponse(status: number, message: string) {
  return new Response(message, {
    status,
    headers: { ...PRIVATE_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
  });
}

// Abuse protection only - far above any real use (a student downloading their
// own report a few times, a lecturer exporting a dozen sessions). Keyed by the
// signed-in account, in process memory like the rest of the rate limiting.
const LIMIT_PER_MINUTE = 30;

// Rendering is synchronous CPU work (~25-80 ms per document) on the same
// single event loop that runs live HootArena / LIVE games. Renders therefore
// run one at a time, each after a setImmediate yield, so pending socket and
// HTTP I/O is always handled between two documents: a burst of downloads can
// delay a live game's events by about one render, never by the whole burst.
// No throughput is lost - synchronous renders never overlap anyway.
let renderChain: Promise<unknown> = Promise.resolve();
function renderQueued(report: AnyReport): Promise<Buffer> {
  const run = renderChain
    .then(() => new Promise<void>((resolve) => setImmediate(resolve)))
    .then(() => renderReportPdf(report));
  renderChain = run.catch(() => undefined);
  return run;
}

export async function reportResponse<T extends AnyReport>(
  load: () => Promise<ReportResult<T>>,
  filename: (report: T) => ReportFilename,
): Promise<Response> {
  const viewer = (await getCurrentStaff()) ?? (await getCurrentStudent());
  if (viewer && !checkRateLimit(`report:${viewer.id}`, LIMIT_PER_MINUTE, 60_000)) {
    return textResponse(429, "Too many report downloads in a short time. Please wait a minute and try again.");
  }

  let result: ReportResult<T>;
  try {
    result = await load();
  } catch (err) {
    console.error("academic report: load failed", err instanceof Error ? err.message : err);
    return textResponse(500, "Unable to generate the report. Please try again.");
  }
  if (!result.ok) return textResponse(result.status, result.message);

  let pdf: Buffer;
  try {
    pdf = await renderQueued(result.report);
  } catch (err) {
    // Log the failure, never the report content.
    console.error("academic report: render failed", result.report.kind, err instanceof Error ? err.message : err);
    return textResponse(500, "Unable to generate the report. Please try again.");
  }

  return new Response(new Uint8Array(pdf), {
    status: 200,
    headers: {
      ...PRIVATE_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.length),
      "Content-Disposition": contentDisposition(filename(result.report)),
    },
  });
}
