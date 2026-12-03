"use client";

import { useRef } from "react";

/**
 * Submit with an in-page confirmation instead of window.confirm(). The
 * review page is watched by the quiz anti-cheat guard, and a native dialog
 * can blur the window on some platforms (notably iOS Safari) - which the
 * guard must treat as leaving the quiz. An in-page <dialog> never takes
 * focus away from the page, so confirming a submit can't be counted as a
 * tab switch. It also matches the rest of the UI.
 *
 * Both buttons live inside the review page's <form>, so "Yes, submit quiz"
 * is a real submit button of that form (Server Action, SubmitGuard and the
 * no-JS fallback all unchanged).
 */
export function SubmitQuizButton() {
  const dialogRef = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button type="button" className="btn btn-primary" aria-haspopup="dialog" onClick={() => dialogRef.current?.showModal()}>
        Submit quiz
      </button>
      <dialog
        ref={dialogRef}
        className="sa-confirm"
        aria-labelledby="sa-submit-title"
        aria-describedby="sa-submit-detail"
        onClick={(e) => {
          // Click on the backdrop (outside the card) cancels.
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="sa-confirm-card">
          <h2 id="sa-submit-title">Submit this quiz?</h2>
          <p id="sa-submit-detail">You won&apos;t be able to change any answers after this.</p>
          <div className="sa-confirm-actions">
            <button type="button" className="btn btn-outline" onClick={() => dialogRef.current?.close()}>
              Keep reviewing
            </button>
            <button type="submit" className="btn btn-primary">
              Yes, submit quiz
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
