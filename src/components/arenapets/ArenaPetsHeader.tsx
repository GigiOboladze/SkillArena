import { ArenaPointIcon } from "@/components/ArenaPointIcon";
import { ArenaPetsTabs } from "./ArenaPetsTabs";

/**
 * Shared ArenaPets header: title, tagline, the student's AVAILABLE
 * (spendable) ArenaPoints and the three tabs. Rendered by each page (not the
 * layout) so the balance is re-read from the server on every navigation.
 */
export function ArenaPetsHeader({ balance, ownedCount }: { balance: number; ownedCount: number }) {
  return (
    <header className="flex flex-col gap-3">
      <div className="ap-head">
        <div className="ap-title">
          <h1 className="ap-h1">ArenaPets</h1>
          <p className="ap-tagline">
            <b>Earn.</b> Collect. Evolve.
          </p>
        </div>
        <div className="ap-balance" title="Spending ArenaPoints on pets never lowers your leaderboard score.">
          <span className="ap-balance-coin">
            <ArenaPointIcon size={26} />
          </span>
          <span>
            <span className="ap-balance-num" data-testid="ap-balance">
              {balance.toLocaleString("en-US")}
            </span>
            <span className="ap-balance-label">Available ArenaPoints</span>
          </span>
        </div>
      </div>
      <ArenaPetsTabs ownedCount={ownedCount} />
    </header>
  );
}
