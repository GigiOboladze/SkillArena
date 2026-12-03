import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentStudent } from "@/lib/session";
import { getAvailableArenaPoints, getMarketplaceCatalog, getOwnedPets } from "@/lib/arenapets/economy";
import { ArenaPetsHeader } from "@/components/arenapets/ArenaPetsHeader";
import { MarketplaceView } from "@/components/arenapets/MarketplaceView";

export const metadata: Metadata = { title: "Marketplace · ArenaPets" };

export default async function MarketplacePage({ searchParams }: PageProps<"/dashboard/arenapets/marketplace">) {
  const student = await getCurrentStudent();
  if (!student) redirect("/login");
  const [balance, catalog, owned, sp] = await Promise.all([
    getAvailableArenaPoints(student.id),
    getMarketplaceCatalog(),
    getOwnedPets(student.id),
    searchParams,
  ]);
  const requested = typeof sp.pet === "string" ? sp.pet : null;
  const ownedIds = owned.map((o) => o.pet.id);
  return (
    <>
      <ArenaPetsHeader balance={balance} ownedCount={owned.length} />
      <MarketplaceView catalog={catalog} ownedPetIds={ownedIds} balance={balance} initialSlug={requested} />
    </>
  );
}
