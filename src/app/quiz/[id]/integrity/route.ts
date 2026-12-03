import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getCurrentStudent } from "@/lib/session";
import { CLIENT_EVENT_ID, getAttemptIntegrityState, recordTabSwitch } from "@/lib/quiz-integrity";

// Tab-switch reporting / reconciliation endpoint for the quiz integrity guard
// (src/app/quiz/[id]/QuizIntegrityGuard.tsx).
//
// A route handler rather than a Server Action on purpose: Server Actions are
// serialized by the client router's action queue (a report could sit behind a
// slow answer-selection action) and every call pays for an RSC re-render. This
// is a plain fetch the client can send with `keepalive` while the tab is
// being hidden, retry with backoff, and dedupe by event id.
//
// Auth: proxy.ts already bounces requests without a student session for
// /quiz/*; this re-verifies the session against the database (deactivated
// account, invalidated session) and only ever touches the caller's own
// attempt. Body: {"eventId": "<id>"} to report a departure, {} to just read
// the current state.

export const dynamic = "force-dynamic";

/**
 * Same-origin check (CSRF). A forged cross-site report could otherwise fail a
 * student's quiz. Mirrors the Server Action rule: the Origin's host must
 * match the forwarded host / host the request arrived on.
 */
function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) {
    // Browsers always send Origin on a cross-origin POST; a missing one is a
    // same-origin or non-browser request. Fetch Metadata closes the gap.
    const site = request.headers.get("sec-fetch-site");
    return !site || site === "same-origin";
  }
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(",")[0].trim();
  return originHost === host;
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOrigin(request)) return json({ error: "forbidden" }, 403);

  const student = await getCurrentStudent();
  if (!student) return json({ error: "unauthenticated" }, 401);

  const { id: quizId } = await params;

  let eventId: string | null = null;
  try {
    const body = (await request.json()) as { eventId?: unknown } | null;
    if (body && typeof body.eventId === "string") eventId = body.eventId;
  } catch {
    // Empty/invalid body = a state read.
  }
  if (eventId !== null && !CLIENT_EVENT_ID.test(eventId)) return json({ error: "bad event id" }, 400);

  const state = eventId
    ? await recordTabSwitch(student.id, quizId, eventId)
    : await getAttemptIntegrityState(student.id, quizId);
  // The dashboard lists this attempt's status; make sure no cached render
  // keeps showing a failed attempt as "in progress".
  if (state.failed) revalidatePath("/dashboard");
  return json(state);
}
