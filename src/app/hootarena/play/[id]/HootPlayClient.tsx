"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getHootSocket } from "@/lib/hootarena/socket-client";
import type {
  HootClientQuestion,
  HootRevealPayload,
  HootLobbyPlayer,
  HootYourLeaderboardPayload,
  HootYourAnswerResultPayload,
  HootKickedPayload,
} from "@/lib/hootarena/socket-events";
import { ArenaArt, Avatar, Confetti, HootPill, HootStage, Podium, QuestionProgress, TimerRing } from "@/components/hootarena/ui";
import { IconArrowLeft, IconCheck, IconClock, IconUsers, IconWifiOff, IconX, IconStar } from "@/components/hootarena/icons";
import { ReportDownloadButton } from "@/components/reports/ReportDownloadButton";

type Phase = "connecting" | "lobby" | "question" | "reveal" | "leaderboard" | "finished" | "kicked";

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

export function HootPlayClient({
  gameId,
  playerId,
  clientToken,
  username,
  gameTitle,
  pin,
  reportHref = null,
  endedOnLoad = false,
}: {
  gameId: string;
  playerId: string;
  clientToken: string;
  username: string;
  gameTitle: string;
  pin: string;
  /** Set only when this player is linked to the signed-in student account (see page.tsx). */
  reportHref?: string | null;
  /** The game was already FINISHED when this page loaded (the server then refuses player:join). */
  endedOnLoad?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("connecting");
  const [players, setPlayers] = useState<HootLobbyPlayer[]>([]);
  const [question, setQuestion] = useState<HootClientQuestion | null>(null);
  const [reveal, setReveal] = useState<HootRevealPayload | null>(null);
  const [yourResult, setYourResult] = useState<HootYourAnswerResultPayload | null>(null);
  const [standing, setStanding] = useState<HootYourLeaderboardPayload | null>(null);
  const [hasAnswered, setHasAnswered] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [timeLeft, setTimeLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [kickReason, setKickReason] = useState<HootKickedPayload["reason"] | null>(null);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const socket = getHootSocket();

    // Re-run on every (re)connect, not just once at mount - socket.io
    // reconnects transparently after a network blip/tab suspend without a
    // page reload, which hands the server a brand-new socket with none of
    // the old one's room membership or socket.data. Without re-joining,
    // the client is silently stranded: it looks connected locally, but the
    // server no longer has it in the game room, so no further events ever
    // arrive and the student has to manually refresh to recover. player:join
    // is already idempotent and fully phase-aware (see restoreHootStateForSocket
    // server-side), so calling it again here is exactly "ask the server for
    // the current authoritative state", not a fresh join.
    const join = () => {
      setOnline(true);
      socket.emit("player:join", { gameId, playerId, clientToken }, (ok, err) => {
        if (!ok) {
          setError(err ?? "Could not join this game.");
          return;
        }
        setPhase((p) => (p === "connecting" ? "lobby" : p));
      });
    };
    const onDisconnect = () => setOnline(false);

    if (socket.connected) join();
    socket.on("connect", join);
    socket.on("disconnect", onDisconnect);

    const onLobby = ({ players }: { players: HootLobbyPlayer[] }) => setPlayers(players);
    const onQuestion = (q: HootClientQuestion) => {
      setQuestion(q);
      setReveal(null);
      setYourResult(null);
      setHasAnswered(false);
      setSelectedIds([]);
      setTimeLeft(Math.max(0, Math.ceil(q.timeLimitSec - (Date.now() - q.startedAt) / 1000)));
      setPhase("question");
    };
    const onReveal = (r: HootRevealPayload) => {
      setReveal(r);
      setPhase("reveal");
    };
    const onLeaderboard = (payload: HootYourLeaderboardPayload) => {
      setStanding(payload);
      setPhase("leaderboard");
    };
    const onFinished = (payload: HootYourLeaderboardPayload) => {
      setStanding(payload);
      setPhase("finished");
    };
    const onYourResult = (r: HootYourAnswerResultPayload) => {
      setYourResult(r);
      setHasAnswered(true); // covers the reconnect-replay case, arriving before any tile was ever tapped this session
    };
    const onKicked = (payload: HootKickedPayload) => {
      setKickReason(payload.reason);
      setPhase("kicked");
    };

    socket.on("lobby:update", onLobby);
    socket.on("phase:question", onQuestion);
    socket.on("phase:reveal", onReveal);
    socket.on("leaderboard:you", onLeaderboard);
    socket.on("finished:you", onFinished);
    socket.on("answer:you", onYourResult);
    socket.on("kicked", onKicked);

    return () => {
      socket.off("connect", join);
      socket.off("disconnect", onDisconnect);
      socket.off("lobby:update", onLobby);
      socket.off("phase:question", onQuestion);
      socket.off("phase:reveal", onReveal);
      socket.off("leaderboard:you", onLeaderboard);
      socket.off("finished:you", onFinished);
      socket.off("answer:you", onYourResult);
      socket.off("kicked", onKicked);
    };
  }, [gameId, playerId, clientToken]);

  useEffect(() => {
    if (phase !== "question" || !question) return;
    const tick = () => {
      const elapsed = (Date.now() - question.startedAt) / 1000;
      setTimeLeft(Math.max(0, Math.ceil(question.timeLimitSec - elapsed)));
    };
    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [phase, question]);

  function submitAnswer(ids: string[]) {
    if (!question || hasAnswered) return;
    setSelectedIds(ids);
    setHasAnswered(true);
    getHootSocket().emit("player:answer", { gameId, questionId: question.questionId, selectedOptionIds: ids });
  }

  function tapOption(optionId: string) {
    if (!question || hasAnswered || timeLeft <= 0) return;
    if (question.type === "MULTIPLE_CHOICE") {
      setSelectedIds((prev) => (prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId]));
    } else {
      // Single Choice / True-False: tapping a tile submits immediately, same feel as the legacy live-quiz mode.
      submitAnswer([optionId]);
    }
  }

  const titleChip = (
    <span className="ha-chip ha-hide-sm" title={gameTitle}>
      <span>
        <span className="ha-chip-title">{gameTitle}</span>
        <span className="ha-chip-sub">HootArena game</span>
      </span>
    </span>
  );
  const offlineBadge = !online ? (
    <span className="ha-status ha-status-bad" role="status">
      <IconWifiOff size={16} />
      Reconnecting...
    </span>
  ) : null;
  const stage = (children: React.ReactNode, opts?: { center?: boolean; live?: boolean; decor?: boolean }) => (
    <HootStage
      live={opts?.live}
      decor={opts?.decor ?? true}
      bodyClassName={opts?.center ? "ha-center" : ""}
      right={
        <>
          {offlineBadge}
          {titleChip}
        </>
      }
    >
      {children}
    </HootStage>
  );

  if (error) {
    return stage(
      <div className="ha-panel ha-result ha-result-bad">
        <span className="ha-result-icon">
          <IconX size={40} />
        </span>
        <p className="text-lg font-bold">{error}</p>
        {endedOnLoad && reportHref && (
          // Reopened after the game ended: the student's own report is still available.
          <ReportDownloadButton
            href={reportHref}
            label="Download My Submission"
            ariaLabel="Download my HootArena submission (PDF)"
            className="ha-btn ha-btn-outline"
            align="center"
          />
        )}
        <Link href="/hootarena" className="ha-btn ha-btn-outline mt-2">
          <IconArrowLeft />
          Back
        </Link>
      </div>,
      { center: true }
    );
  }

  if (phase === "kicked") {
    return stage(
      <div className="ha-panel ha-result ha-result-time">
        <span className="ha-result-icon">
          <IconWifiOff size={38} />
        </span>
        <p className="text-lg font-bold">
          {kickReason === "duplicate-session"
            ? "You joined this game from another device or tab, so this session was disconnected."
            : "You've been disconnected from this game."}
        </p>
        <Link href="/hootarena" className="ha-btn ha-btn-outline mt-2">
          <IconArrowLeft />
          Back
        </Link>
      </div>,
      { center: true }
    );
  }

  if (phase === "connecting") {
    return stage(
      <div className="flex flex-col items-center gap-3" role="status">
        <span className="ha-spinner" style={{ width: "2.5rem", height: "2.5rem", borderWidth: 4, color: "var(--ha-violet)" }} />
        <p className="ha-lead">Connecting to the arena...</p>
      </div>,
      { center: true }
    );
  }

  if (phase === "lobby") {
    return stage(
      <div className="ha-lobby">
        <div className="ha-lobby-head">
          <span className="ha-hide-compact">
            <HootPill />
          </span>
          <h1 className="ha-h1">
            You&apos;re in the <span className="ha-accent">Arena!</span>
          </h1>
          <p className="ha-lead">Waiting for your teacher to start the game...</p>
          <span className="ha-chip" style={{ borderColor: "var(--ha-border-strong)" }}>
            <Avatar name={username} style={{ width: "1.8rem", height: "1.8rem", fontSize: "0.68rem" }} />
            <span className="font-semibold">Playing as {username}</span>
          </span>
        </div>

        <div className="ha-lobby-grid">
          <section className="ha-panel ha-panel-glow ha-lobby-code" aria-label="Game code">
            <div className="ha-hide-sm ha-hide-compact" style={{ width: "min(100%, 15rem)" }} aria-hidden>
              <ArenaArt />
            </div>
            <span className="ha-label">Game code</span>
            <span className="ha-pin ha-accent">{pin}</span>
            <span className="ha-show-sm ha-hide-compact font-semibold" style={{ overflowWrap: "anywhere" }}>
              {gameTitle}
            </span>
            <div className="ha-lobby-wait" role="status">
              <span className="ha-spinner" aria-hidden />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="block font-bold">Host is preparing the game</span>
                <span className="ha-muted ha-hide-compact block text-sm">The first question appears here automatically.</span>
                <span className="ha-indeterminate mt-2 block" aria-hidden />
              </span>
            </div>
          </section>

          <section className="ha-panel ha-lobby-players" aria-label="Players in lobby">
            <div className="ha-panel-head">
              <span className="ha-count-icon">
                <IconUsers size={22} />
              </span>
              <span>
                <span className="ha-muted block text-sm font-semibold">Players in lobby</span>
                <span className="block text-2xl font-extrabold ha-num" aria-live="polite">
                  {players.length}
                </span>
              </span>
            </div>
            <ul className="ha-players ha-scroll" style={{ flex: 1 }}>
              {players.map((p) => {
                const you = p.playerId === playerId;
                return (
                  <li key={p.playerId} className={`ha-player ${you ? "ha-player-you" : ""}`}>
                    <Avatar name={p.username} />
                    <span className="ha-player-name">
                      {p.username}
                      {you && <span className="ha-you"> (You)</span>}
                    </span>
                    <span className="ha-dot" aria-hidden />
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    );
  }

  if (phase === "question" && question) {
    const isMulti = question.type === "MULTIPLE_CHOICE";
    const locked = hasAnswered || timeLeft <= 0;
    return stage(
      <div className="ha-play">
        <div className="ha-play-meta">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="font-bold">
              Question {question.index + 1} <span className="ha-muted">of {question.total}</span>
            </span>
            <QuestionProgress index={question.index} total={question.total} />
          </div>
          <TimerRing timeLeft={timeLeft} total={question.timeLimitSec} size="clamp(3.6rem, 10vh, 5.5rem)" stroke={9} />
        </div>

        <div className="ha-panel ha-panel-glow ha-play-q ha-scroll">
          <h1>{question.text}</h1>
          {isMulti && !hasAnswered && <p className="ha-muted mt-1 text-sm font-semibold">Select every correct answer, then submit.</p>}
        </div>

        <div className={`ha-answers ha-play-answers ${question.options.some((o) => o.text.length > 38) ? "ha-answers-stack" : ""}`}>
          {question.options.map((opt, i) => {
            const selected = selectedIds.includes(opt.id);
            const state = selected ? "ha-answer-selected" : locked ? "ha-answer-dimmed" : "";
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => tapOption(opt.id)}
                disabled={locked}
                aria-pressed={selected}
                className={`ha-answer ${state}`}
              >
                <span className="ha-answer-letter" aria-hidden>
                  {LETTERS[i]}
                </span>
                <span className="ha-answer-text">{opt.text}</span>
                {selected && (
                  <span className="ha-answer-check" aria-hidden>
                    <IconCheck size={22} />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="ha-play-foot">
          {isMulti && !hasAnswered && (
            <button
              type="button"
              onClick={() => submitAnswer(selectedIds)}
              disabled={selectedIds.length === 0 || timeLeft <= 0}
              className="ha-btn ha-btn-primary ha-btn-block"
              style={{ maxWidth: "28rem" }}
            >
              Submit Answer
            </button>
          )}
          {hasAnswered && (
            <p className="ha-status" role="status" style={{ background: "var(--ha-violet-soft)", color: "var(--ha-violet-ink)", borderColor: "var(--ha-border-strong)" }}>
              <IconCheck size={16} />
              Locked in - waiting for the others...
            </p>
          )}
          {!hasAnswered && timeLeft <= 0 && <p className="ha-status">Time&apos;s up - waiting for the reveal...</p>}
        </div>
      </div>,
      { live: true }
    );
  }

  if (phase === "reveal" && reveal) {
    const kind = yourResult ? (yourResult.isCorrect ? "good" : "bad") : "time";
    return stage(
      <div className={`ha-panel ha-panel-glow ha-result ha-result-${kind}`} role="status" aria-live="polite">
        <span className="ha-result-icon">
          {kind === "good" ? <IconCheck size={44} /> : kind === "bad" ? <IconX size={42} /> : <IconClock size={42} />}
        </span>
        <p className="ha-result-title">{yourResult ? (yourResult.isCorrect ? "Correct!" : "Not quite") : "Time's up!"}</p>
        {yourResult && yourResult.pointsAwarded > 0 && (
          <span className="ha-points">
            <IconStar size={18} />+{yourResult.pointsAwarded} points
          </span>
        )}
        {yourResult && !yourResult.isCorrect && <p className="ha-muted">No points this round - the next question is a fresh chance.</p>}
        {!yourResult && <p className="ha-muted">You didn&apos;t answer this one in time.</p>}
        <p className="mt-3 text-sm font-semibold ha-muted ha-num">
          {reveal.answeredCount}/{reveal.totalPlayers} answered
        </p>
        <p className="ha-muted text-sm">Waiting for the leaderboard...</p>
      </div>,
      { center: true, live: true }
    );
  }

  if ((phase === "leaderboard" || phase === "finished") && standing) {
    const finished = phase === "finished";
    const youKey = standing.youAreInTop3 ? standing.top3.find((e) => e.username === username)?.username : undefined;
    return stage(
      <>
        {finished && <Confetti count={22} />}
        <div className="ha-standing">
          {finished ? (
            <>
              <span className="ha-hide-compact">
                <HootPill>Game over!</HootPill>
              </span>
              <h1 className="ha-h2">
                Your <span className="ha-accent">final score</span>
              </h1>
            </>
          ) : (
            <span className="ha-label">Leaderboard so far</span>
          )}
          <span className="ha-standing-score ha-gold-text">{standing.yourScore.toLocaleString()}</span>
          <span className="ha-muted text-sm font-semibold">points{!finished && standing.pointsThisRound > 0 ? ` · +${standing.pointsThisRound} this round` : ""}</span>
          {standing.youAreInTop3 && (
            <span className="ha-points" style={{ fontSize: "1rem" }}>
              You&apos;re in the top 3! 🎉
            </span>
          )}

          {finished ? (
            standing.top3.length > 0 ? (
              <div className="w-full" style={{ marginTop: "0.5rem" }}>
                <Podium entries={standing.top3.map((e) => ({ key: e.username, name: e.username, score: e.score }))} highlightKey={youKey} />
              </div>
            ) : (
              <p className="ha-muted">No one scored this game.</p>
            )
          ) : (
            <div className="w-full">
              <p className="ha-label mb-2 text-left">Top 3</p>
              {standing.top3.length === 0 ? (
                <p className="ha-muted">No one has scored yet.</p>
              ) : (
                <ol className="ha-top3">
                  {standing.top3.map((e, i) => (
                    <li key={e.username} style={e.username === youKey ? { background: "rgba(139,92,246,.16)" } : undefined}>
                      <span className="ha-rank-n">{i + 1}</span>
                      <Avatar name={e.username} />
                      <span className="ha-rank-name">
                        {e.username}
                        {e.username === youKey && <span className="ha-muted"> (You)</span>}
                      </span>
                      <span className="ha-rank-score">{e.score.toLocaleString()}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          {!finished && (
            <p className="ha-status" style={{ background: "var(--ha-violet-soft)", color: "var(--ha-violet-ink)", borderColor: "var(--ha-border-strong)" }}>
              <span className="ha-spinner" aria-hidden />
              Waiting for the next question...
            </p>
          )}
          {finished && reportHref && (
            // The game is already FINISHED in the database when this screen
            // appears, so the student's own submission report is ready.
            <ReportDownloadButton
              href={reportHref}
              label="Download My Submission"
              ariaLabel="Download my HootArena submission (PDF)"
              className="ha-btn ha-btn-outline"
              align="center"
            />
          )}
          {finished && (
            <Link href="/hootarena" className="ha-btn ha-btn-primary" style={{ minWidth: "min(100%, 18rem)" }}>
              <IconArrowLeft />
              Back to HootArena
            </Link>
          )}
        </div>
      </>,
      { center: false }
    );
  }

  return stage(
    <div className="flex flex-col items-center gap-3" role="status">
      <span className="ha-spinner" style={{ width: "2.5rem", height: "2.5rem", borderWidth: 4, color: "var(--ha-violet)" }} />
      <p className="ha-lead">Loading...</p>
    </div>,
    { center: true }
  );
}
