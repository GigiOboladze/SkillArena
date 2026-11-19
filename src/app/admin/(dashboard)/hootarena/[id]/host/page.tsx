import { notFound } from "next/navigation";
import { getStaffWith } from "@/lib/staff-guard";
import { loadHootGameForAdmin } from "@/lib/hootarena/access";
import { prisma } from "@/lib/prisma";
import { generateHootJoinQrDataUrl, hootJoinUrlForPin } from "@/lib/qr";
import { HootHostClient } from "./HootHostClient";

export default async function HootHostPage({ params }: PageProps<"/admin/hootarena/[id]/host">) {
  const admin = await getStaffWith("hoot.host");
  if (!admin) notFound();

  const { id } = await params;
  const game = await loadHootGameForAdmin(admin, id);
  if (!game) notFound();

  const [totalQuestions, qrDataUrl] = await Promise.all([
    prisma.hootQuestion.count({ where: { gameId: game.id } }),
    generateHootJoinQrDataUrl(game.pin),
  ]);
  const full = `${admin.firstName} ${admin.lastName}`.trim();
  const hostName = full && full !== "Admin" ? full : admin.username;

  return (
    <HootHostClient
      gameId={game.id}
      title={game.title}
      pin={game.pin}
      totalQuestions={totalQuestions}
      qrDataUrl={qrDataUrl}
      joinUrl={hootJoinUrlForPin(game.pin)}
      hostName={hostName}
    />
  );
}
