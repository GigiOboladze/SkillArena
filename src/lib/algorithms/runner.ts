import "server-only";
import type { RunnerCaseResult } from "./grading";
import { ALGO_LIMITS } from "./constants";

/**
 * Client for the isolated code runner (runner/server.mjs), which lives on a
 * separate host. The SkillArena process itself NEVER executes student code:
 * it only sends source + stdin over authenticated HTTPS and receives
 * stdout/stderr/exit info back. Expected outputs are never sent.
 *
 * Configuration (server-side env vars only):
 *   ALGO_RUNNER_URL    e.g. https://runner.example.com  (https required unless
 *                      localhost, or ALGO_RUNNER_ALLOW_HTTP=1 on a private network)
 *   ALGO_RUNNER_TOKEN  shared secret, same value as the runner's RUNNER_TOKEN
 * With either missing, code execution is reported as unavailable - nothing is
 * ever graded by a stand-in.
 */

export type RunnerRequest = {
  source: string;
  stdins: string[];
  timeLimitMs: number;
  memoryLimitMb: number;
};

export class RunnerUnavailableError extends Error {
  constructor(public reason: "not_configured" | "unreachable" | "busy" | "bad_response") {
    super(`code runner ${reason}`);
  }
}

type RunnerConfig = { url: string; token: string } | null;

export function runnerConfig(): RunnerConfig {
  const url = (process.env.ALGO_RUNNER_URL || "").trim().replace(/\/+$/, "");
  const token = (process.env.ALGO_RUNNER_TOKEN || "").trim();
  if (!url || token.length < 24) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !local && process.env.ALGO_RUNNER_ALLOW_HTTP !== "1") return null;
  return { url, token };
}

/** Whether real code execution is configured. (Reachability is only known when a run is attempted.) */
export function isExecutionConfigured(): boolean {
  return runnerConfig() !== null;
}

const RETRYABLE = new Set([429, 502, 503, 504]);
const SANDBOXED = new Set(["gvisor", "kata"]);

/**
 * Runs one program against several stdins. Each stdin gets its own fresh
 * sandbox on the runner. Retries once on a transient infrastructure failure -
 * safe because executing a program has no side effects.
 */
export async function executeBatch(req: RunnerRequest): Promise<RunnerCaseResult[]> {
  const cfg = runnerConfig();
  if (!cfg) throw new RunnerUnavailableError("not_configured");

  const body = JSON.stringify({
    language: "javascript",
    source: req.source,
    cases: req.stdins.map((stdin) => ({ stdin })),
    timeLimitMs: req.timeLimitMs,
    memoryLimitMb: req.memoryLimitMb,
    outputLimitBytes: ALGO_LIMITS.outputLimitBytes,
  });
  // Generous ceiling: every case could hit its time limit plus sandbox start-up.
  const timeoutMs = Math.min(180_000, 15_000 + req.stdins.length * (req.timeLimitMs + 4000));

  let lastReason: RunnerUnavailableError["reason"] = "unreachable";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000));
    let res: Response;
    try {
      res = await fetch(`${cfg.url}/v1/run`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.token}` },
        body,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch {
      lastReason = "unreachable";
      continue;
    }
    if (RETRYABLE.has(res.status)) {
      lastReason = res.status === 429 ? "busy" : "unreachable";
      continue;
    }
    if (!res.ok) throw new RunnerUnavailableError("bad_response");
    const json = (await res.json().catch(() => null)) as { results?: RunnerCaseResult[]; isolation?: string } | null;
    const results = json?.results;
    if (!Array.isArray(results) || results.length !== req.stdins.length) throw new RunnerUnavailableError("bad_response");
    // Fail closed: only accept results from a runner that executed them in a
    // kernel-isolated sandbox (gVisor or Kata), never from plain containers.
    if (!SANDBOXED.has(String(json?.isolation))) throw new RunnerUnavailableError("bad_response");
    return results.map((r) => ({
      status: r.status,
      exitCode: typeof r.exitCode === "number" ? r.exitCode : null,
      stdout: String(r.stdout ?? ""),
      stderr: String(r.stderr ?? ""),
      durationMs: Number(r.durationMs) || 0,
    }));
  }
  throw new RunnerUnavailableError(lastReason);
}

/** Student-safe wording for each unavailability reason. */
export function unavailableMessage(reason: RunnerUnavailableError["reason"]): string {
  switch (reason) {
    case "not_configured":
      return "Code execution isn't available on this server yet.";
    case "busy":
      return "The code runner is busy right now. Please try again in a moment.";
    default:
      return "The code execution service is temporarily unavailable. Please try again shortly.";
  }
}
