import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getHootPlayerForGame } from "@/lib/hootarena/player-session";
import { getCurrentStudent } from "@/lib/session";
import { HootPlayClient } from "./HootPlayClient";

export default async function HootArenaPlayPage({ params }: PageProps<"/hootarena/play/[id]">) {
  const { id } = await params;

  const player = await getHootPlayerForGame(id);
  if (!player) redirect("/hootarena");

  // Title + PIN are what the player already saw on the join screen - shown again in the lobby.
  const [game, student] = await Promise.all([
    prisma.hootGame.findUnique({ where: { id }, select: { title: true, pin: true, status: true } }),
    getCurrentStudent(),
  ]);
  // Submission report link only for a player joined under the signed-in
  // student's own account; the report route re-checks ownership anyway.
  const reportHref = student && player.userId === student.id ? `/dashboard/hootarena/${id}/report` : null;

  return (
    <HootPlayClient
      gameId={id}
      playerId={player.id}
      clientToken={player.clientToken}
      username={player.username}
      gameTitle={game?.title ?? "HootArena"}
      pin={game?.pin ?? ""}
      reportHref={reportHref}
      endedOnLoad={game?.status === "FINISHED"}
    />
  );
}
