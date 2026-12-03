"use client";

import { useEffect } from "react";

export default function ArenaPetsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("ArenaPets error", error.digest ?? "", error);
  }, [error]);
  return (
    <div className="ap-panel ap-empty" role="alert">
      <h2>ArenaPets couldn&apos;t load</h2>
      <p>Your pets and ArenaPoints are safe - nothing was changed. Please try again.</p>
      <button type="button" className="ap-btn is-primary" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
