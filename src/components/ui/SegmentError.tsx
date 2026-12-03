"use client";

import Link from "next/link";
import { useEffect } from "react";

/**
 * Error boundary body for a section that renders INSIDE an app shell
 * (dashboard, staff workspace, quiz). Unlike the root error.tsx it leaves the
 * sidebar / bottom navigation in place, so an error on one page never strands
 * the user: they can retry, or just navigate elsewhere. Never shows
 * error.message (could carry internals) - only the digest, which matches the
 * server log line.
 */
export function SegmentError({
  error,
  reset,
  homeHref,
  homeLabel,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  homeHref: string;
  homeLabel: string;
}) {
  useEffect(() => {
    console.error("Unhandled page error", error.digest ?? "", error);
  }, [error]);

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-2 py-12 text-center" role="alert">
      <div className="card w-full max-w-md p-7">
        <h1 className="text-xl font-bold">This page couldn&apos;t load</h1>
        <p className="mt-2 text-sm text-rahoot-muted">
          Something went wrong on our side. Nothing you saved has been lost - try again, or open another section.
        </p>
        {error.digest && <p className="mt-3 font-mono text-xs text-rahoot-muted">Reference: {error.digest}</p>}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={reset} className="btn btn-primary">
            Try again
          </button>
          <Link href={homeHref} className="btn btn-outline">
            {homeLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
