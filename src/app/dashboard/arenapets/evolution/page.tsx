import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentStudent } from "@/lib/session";
import { getAvailableArenaPoints, getOwnedPets, getRecentTransactions, getUpgradeTiers } from "@/lib/arenapets/economy";
import { ArenaPetsHeader } from "@/components/arenapets/ArenaPetsHeader";
import { EvolutionView, type HistoryItem } from "@/components/arenapets/EvolutionView";

export const metadata: Metadata = { title: "Evolution · ArenaPets" };

export default async function EvolutionPage({ searchParams }: PageProps<"/dashboard/arenapets/evolution">) {
  const student = await getCurrentStudent();
  if (!student) redirect("/login");
  const [balance, owned, tiers, recent, sp] = await Promise.all([
    getAvailableArenaPoints(student.id),
    getOwnedPets(student.id),
    getUpgradeTiers(),
    getRecentTransactions(student.id, 5),
    searchParams,
  ]);
  // ?pet= is only a preselection hint: it must be one of THIS student's pets,
  // otherwise it is ignored (never used to read someone else's pet).
  const requested = typeof sp.pet === "string" ? sp.pet : null;
  const initialId = owned.find((p) => p.id === requested)?.id ?? owned.find((p) => p.isEquipped)?.id ?? owned[0]?.id ?? null;
  const history: HistoryItem[] = recent.map((t) => ({
    id: t.id,
    amount: t.amount,
    label:
      t.type === "QUIZ_REWARD"
        ? (t.quizTitle ?? "Quiz")
        : t.type === "PET_PURCHASE"
          ? `Bought ${t.petDefinition?.name ?? "a pet"}`
          : t.type === "PET_MASTERY"
            ? `${t.petDefinition?.name ?? "Pet"} mastered`
            : `${t.petDefinition?.name ?? "Pet"} evolved`,
  }));
  return (
    <>
      <ArenaPetsHeader balance={balance} ownedCount={owned.length} />
      <EvolutionView owned={owned} tiers={tiers} balance={balance} initialId={initialId} history={history} />
    </>
  );
}
