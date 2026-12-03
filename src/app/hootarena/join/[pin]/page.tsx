import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getHootPlayerForGame } from "@/lib/hootarena/player-session";
import { ArenaArt, HootPill, HootStage } from "@/components/hootarena/ui";
import { PendingSubmit } from "@/components/hootarena/client";
import { IconArrowLeft, IconPlay, IconUser } from "@/components/hootarena/icons";
import { joinHootGame } from "./actions";
import { getCurrentStudent } from "@/lib/session";
import { ReportDownloadButton } from "@/components/reports/ReportDownloadButton";

const ERROR_MESSAGES: Record<string, string> = {
  name: "Please enter a nickname.",
  taken: "That nickname is already taken in this game - try another.",
  rate: "Too many attempts - wait a minute and try again.",
};

export default async function HootJoinPinPage({
  params,
  searchParams,
}: PageProps<"/hootarena/join/[pin]">) {
  const { pin } = await params;
  const search = await searchParams;
  const errorMessage = typeof search?.error === "string" ? ERROR_MESSAGES[search.error] ?? null : null;

  const game = await prisma.hootGame.findUnique({ where: { pin } });

  if (!game) {
    return (
      <StatusScreen
        title="PIN not found"
        message={`We couldn't find a game with the PIN "${pin}". Double-check with your teacher.`}
      />
    );
  }

  // Already joined on this device? Skip straight back in.
  const existingPlayer = await getHootPlayerForGame(game.id);
  if (existingPlayer) {
    redirect(`/hootarena/play/${game.id}`);
  }

  const student = await getCurrentStudent();

  if (game.status === "FINISHED") {
    // A signed-in student who took part can still fetch their own submission report here.
    const mine = student
      ? await prisma.hootPlayer.findFirst({ where: { gameId: game.id, userId: student.id }, select: { id: true } })
      : null;
    return (
      <StatusScreen
        title={game.title}
        message="This game has already ended."
        reportHref={mine ? `/dashboard/hootarena/${game.id}/report` : null}
      />
    );
  }

  const joinAction = joinHootGame.bind(null, game.id);

  return (
    <HootStage bodyClassName="ha-join">
      <div className="ha-join-main">
        <span className="ha-hide-compact">
          <HootPill />
        </span>
        <h1 className="ha-h1">
          Join the <span className="ha-accent">Game</span>
        </h1>
        <p className="ha-lead">Enter your nickname and jump into the live arena.</p>

        <form action={joinAction} className="ha-panel ha-panel-glow ha-join-card">
          <div className="ha-join-code">
            <span className="ha-label">Game code</span>
            <span className="ha-pin-box">
              <span className="ha-pin">{game.pin}</span>
            </span>
            <span className="ha-join-game">{game.title}</span>
          </div>

          <div>
            <label htmlFor="ha-nickname" className="ha-field-label">
              Nickname
            </label>
            <div className="ha-input-wrap">
              <IconUser />
              <input
                id="ha-nickname"
                name="username"
                required
                maxLength={40}
                className="ha-input"
                placeholder="Choose a nickname..."
                autoFocus
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="go"
                aria-invalid={errorMessage ? true : undefined}
                aria-describedby={errorMessage ? "ha-join-error" : undefined}
              />
            </div>
            {errorMessage && (
              <p id="ha-join-error" className="ha-error" role="alert">
                {errorMessage}
              </p>
            )}
          </div>

          <PendingSubmit pendingLabel="Joining...">
            <IconPlay size={22} />
            Join Game
          </PendingSubmit>
        </form>
        {student ? (
          <p className="ha-muted text-sm ha-hide-compact">
            Signed in as {student.firstName}: your answers are saved to your SkillArena account, so you can download your submission
            (PDF) after the game. Other players only see your nickname.
          </p>
        ) : (
          <p className="ha-muted text-sm ha-hide-compact">No account needed - pick any nickname your teacher will recognise.</p>
        )}
      </div>
      <div className="ha-art" aria-hidden>
        <ArenaArt />
      </div>
    </HootStage>
  );
}

function StatusScreen({ title, message, reportHref = null }: { title: string; message: string; reportHref?: string | null }) {
  return (
    <HootStage bodyClassName="ha-center">
      <div className="ha-panel ha-result" style={{ gap: "0.85rem" }}>
        <HootPill />
        <h1 className="ha-h2" style={{ overflowWrap: "anywhere" }}>
          {title}
        </h1>
        <p className="ha-lead">{message}</p>
        {reportHref && (
          <ReportDownloadButton
            href={reportHref}
            label="Download My Submission"
            ariaLabel="Download my HootArena submission (PDF)"
            className="ha-btn ha-btn-primary mt-2"
            align="center"
          />
        )}
        <Link href="/hootarena" className="ha-btn ha-btn-outline mt-2">
          <IconArrowLeft />
          Try another PIN
        </Link>
      </div>
    </HootStage>
  );
}
