import { ArenaArt, HootPill, HootStage } from "@/components/hootarena/ui";
import { PendingSubmit } from "@/components/hootarena/client";
import { IconArrowRight } from "@/components/hootarena/icons";
import { goToHootPin } from "./actions";

export default async function HootArenaEntryPage({
  searchParams,
}: PageProps<"/hootarena">) {
  const params = await searchParams;
  const hasError = params?.error === "empty";

  return (
    <HootStage bodyClassName="ha-join">
      <div className="ha-join-main">
        <span className="ha-hide-compact">
          <HootPill />
        </span>
        <h1 className="ha-h1">
          Enter the <span className="ha-accent">Game PIN</span>
        </h1>
        <p className="ha-lead">Your teacher shows it on the big screen, next to the QR code.</p>

        <form action={goToHootPin} className="ha-panel ha-panel-glow ha-join-card">
          <label htmlFor="ha-pin-input" className="ha-label" style={{ textAlign: "center" }}>
            Game PIN
          </label>
          <input
            id="ha-pin-input"
            name="pin"
            required
            autoFocus
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            minLength={6}
            autoComplete="off"
            enterKeyHint="go"
            placeholder="123456"
            className="ha-input ha-pin"
            style={{ paddingLeft: "1.2rem", textAlign: "center", fontSize: "clamp(1.6rem, 6vw, 2.4rem)", letterSpacing: "0.3em" }}
            aria-invalid={hasError || undefined}
            aria-describedby={hasError ? "ha-pin-error" : undefined}
          />
          {hasError && (
            <p id="ha-pin-error" className="ha-error" role="alert">
              Please enter the 6-digit Game PIN.
            </p>
          )}
          <PendingSubmit pendingLabel="Finding game...">
            Continue
            <IconArrowRight size={22} />
          </PendingSubmit>
        </form>
      </div>
      <div className="ha-art" aria-hidden>
        <ArenaArt />
      </div>
    </HootStage>
  );
}
