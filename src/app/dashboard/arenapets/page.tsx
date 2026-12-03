import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentStudent } from "@/lib/session";
import { getAvailableArenaPoints, getCollectibleCount, getOwnedPets, getUpgradeTiers } from "@/lib/arenapets/economy";
import { ArenaPetsHeader } from "@/components/arenapets/ArenaPetsHeader";
import { CollectionView } from "@/components/arenapets/CollectionView";

export const metadata: Metadata = { title: "My Collection · ArenaPets" };

export default async function MyCollectionPage() {
  const student = await getCurrentStudent();
  if (!student) redirect("/login");
  const [balance, owned, tiers, collectible] = await Promise.all([
    getAvailableArenaPoints(student.id),
    getOwnedPets(student.id),
    getUpgradeTiers(),
    getCollectibleCount(),
  ]);
  return (
    <>
      <ArenaPetsHeader balance={balance} ownedCount={owned.length} />
      <CollectionView owned={owned} tiers={tiers} balance={balance} collectible={collectible} />
    </>
  );
}
