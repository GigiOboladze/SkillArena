"use client";

import { useState } from "react";
import { CodeEditor } from "@/components/algorithms/CodeEditor";

/**
 * Starter code (shown to students) and reference solution (never shown to
 * students; used to prove the test cases are solvable). Both editors post
 * through hidden inputs, so this is an ordinary server-action form.
 */
export function CodeFields({
  action,
  starterCode,
  referenceSolution,
  readOnly,
}: {
  action: (formData: FormData) => void | Promise<void>;
  starterCode: string;
  referenceSolution: string;
  readOnly: boolean;
}) {
  const [starter, setStarter] = useState(starterCode);
  const [reference, setReference] = useState(referenceSolution);
  const dirty = starter !== starterCode || reference !== referenceSolution;

  return (
    <form action={action} className="sa-al-form">
      <div>
        <p className="sa-al-section-label">Starter code &middot; shown in the student&apos;s editor</p>
        <CodeEditor name="starterCode" value={starter} onChange={setStarter} height={240} readOnly={readOnly} ariaLabel="Starter code" />
      </div>
      <div>
        <p className="sa-al-section-label">Reference solution &middot; never shown to students</p>
        <CodeEditor name="referenceSolution" value={reference} onChange={setReference} height={300} readOnly={readOnly} ariaLabel="Reference solution" />
      </div>
      {!readOnly && (
        <div className="sa-al-actions">
          <button type="submit" className="sa-al-btn is-primary" disabled={!dirty}>
            Save code
          </button>
          {dirty && <span className="sa-al-muted text-sm">Unsaved changes</span>}
        </div>
      )}
    </form>
  );
}
