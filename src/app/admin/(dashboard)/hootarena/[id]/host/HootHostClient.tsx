"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getHootSocket } from "@/lib/hootarena/socket-client";
import type {
  HootClientQuestion,
  HootAdminRevealPayload,
  HootLobbyPlayer,
  HootHostLeaderboardPayload,
  HootLeaderboardEntry,
} from "@/lib/hootarena/socket-events";
import { Avatar, Confetti, HootStage, Podium, QuestionProgress, TimerRing } from "@/components/hootarena/ui";
import { ConfirmDialog, CopyButton, FullscreenButton } from "@/components/hootarena/client";
import { ReportDownloadButton } from "@/components/reports/ReportDownloadButton";
import {
  Crown,
  IconArrowLeft,
  IconArrowRight,
  IconBars,
  IconCalendar,
  IconCheck,
  IconCopy,
  IconExit,
  IconEye,
  IconGamepad,
  IconLink,
  IconPlay,
  IconQuestion,
  IconStop,
  IconTrophy,
  IconUsers,
  IconWifiOff,
} from "@/components/hootarena/icons";

type Phase = "connecting" | "lobby" | "question" | "reveal" | "leaderboard" | "finished";

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

export function HootHostClient({
  gameId,
  title,
  pin,
  totalQuestions,
  qrDataUrl,
  joinUrl,
  hostName,
}: {
  gameId: string;
  title: string;
  pin: string;
  totalQuestions: number;
  qrDataUrl: string;
  joinUrl: string;
  hostName: string;
}) {
  const [phase, setPhase] = useState<Phase>("connecting");
  const [players, setPlayers] = useState<HootLobbyPlayer[]>([]);
  const [question, setQuestion] = useState<HootClientQuestion | null>(null);
  const [reveal, setReveal] = useState<HootAdminRevealPayload | null>(null);
  const [board, setBoard] = useState<HootHostLeaderboardPayload | null>(null);
  const [answeredCount, setAnsweredCount] = useState(0);
  // The authoritative player count for the current round, as reported by the
  // server alongside each answer. `players` above only tracks lobby:update,
  // which the server deliberately stops broadcasting once the game leaves
  // LOBBY - so using players.length mid-question showed a stale lobby
  // snapshot that disagreed with the reveal screen whenever someone joined
  // late. This follows the server's own `totalPlayers` instead.
  const [roundTotalPlayers, setRoundTotalPlayers] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [confirmEnd, setConfirmEnd] = useState(false);
  // Guards against a double click sending host:next twice (which would skip
  // straight past a phase). Cleared by the next phase event from the server.
  const [pending, setPending] = useState(false);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Rank movement between leaderboards: previous rank per playerId, kept
  // client-side only (derived from two real boards - nothing new from the server).
  const prevRanks = useRef<Map<string, number>>(new Map());
  const [deltas, setDeltas] = useState<Map<string, number>>(new Map());

  const clearPending = useCallback(() => {
    setPending(false);
    if (pendingTimer.current) clearTimeout(pendingTimer.current);
  }, []);

  useEffect(() => {
    const socket = getHootSocket();

    // Re-run on every (re)connect, not just once at mount - see the
    // identical comment in HootPlayClient. A host losing wifi for a few
    // seconds mid-class must not lose control of the game.
    const join = () => {
      setOnline(true);
      socket.emit("host:join", { gameId }, (ok, err) => {
        if (!ok) {
          setError(err ?? "Could not host this game - this account doesn't have access to it.");
          return;
        }
        setPhase((p) => (p === "connecting" ? "lobby" : p));
      });
    };
    const onDisconnect = () => setOnline(false);

    if (socket.connected) join();
    socket.on("connect", join);
    socket.on("disconnect", onDisconnect);

    const applyBoard = (payload: HootHostLeaderboardPayload) => {
      const next = new Map<string, number>();
      const d = new Map<string, number>();
      payload.leaderboard.forEach((e, i) => {
        next.set(e.playerId, i + 1);
        const before = prevRanks.current.get(e.playerId);
        if (before !== undefined) d.set(e.playerId, before - (i + 1));
      });
      prevRanks.current = next;
      setDeltas(d);
      setBoard(payload);
    };

    const onLobby = ({ players }: { players: HootLobbyPlayer[] }) => {
      setPlayers(players);
      setRoundTotalPlayers(players.length);
    };
    const onQuestion = (q: HootClientQuestion) => {
      setQuestion(q);
      setReveal(null);
      setAnsweredCount(0);
      setTimeLeft(Math.max(0, Math.ceil(q.timeLimitSec - (Date.now() - q.startedAt) / 1000)));
      setPhase("question");
      clearPending();
    };
    const onReveal = (r: HootAdminRevealPayload) => {
      setReveal(r);
      setPhase("reveal");
      clearPending();
    };
    const onLeaderboard = (payload: HootHostLeaderboardPayload) => {
      applyBoard(payload);
      setPhase("leaderboard");
      clearPending();
    };
    const onFinished = (payload: HootHostLeaderboardPayload) => {
      applyBoard(payload);
      setPhase("finished");
      clearPending();
      setConfirmEnd(false);
    };
    const onCount = ({ answered, total }: { answered: number; total: number }) => {
      setAnsweredCount(answered);
      setRoundTotalPlayers(total);
    };

    socket.on("lobby:update", onLobby);
    socket.on("phase:question", onQuestion);
    socket.on("phase:reveal:host", onReveal);
    socket.on("leaderboard:host", onLeaderboard);
    socket.on("finished:host", onFinished);
    socket.on("answer:count", onCount);

    return () => {
      socket.off("connect", join);
      socket.off("disconnect", onDisconnect);
      socket.off("lobby:update", onLobby);
      socket.off("phase:question", onQuestion);
      socket.off("phase:reveal:host", onReveal);
      socket.off("leaderboard:host", onLeaderboard);
      socket.off("finished:host", onFinished);
      socket.off("answer:count", onCount);
    };
  }, [gameId, clearPending]);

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

  function send(event: "host:start" | "host:next") {
    if (pending || !online) return;
    setPending(true);
    // Safety valve: if no phase event arrives (dropped connection), re-enable the control.
    if (pendingTimer.current) clearTimeout(pendingTimer.current);
    pendingTimer.current = setTimeout(() => setPending(false), 5000);
    getHootSocket().emit(event, { gameId });
  }
  const endGame = () => {
    setConfirmEnd(false);
    getHootSocket().emit("host:end", { gameId });
  };
  const onCancelEnd = useCallback(() => setConfirmEnd(false), []);

  const isLastQuestion = question ? question.index === totalQuestions - 1 : false;
  const questionTotal = question?.total ?? totalQuestions;

  const right = (
    <>
      {!online && (
        <span className="ha-status ha-status-bad" role="status">
          <IconWifiOff size={16} />
          Reconnecting...
        </span>
      )}
      <FullscreenButton />
      <Link href={`/admin/hootarena/${gameId}`} className="ha-ghost-btn" aria-label="Exit presentation mode">
        <IconExit size={18} />
        <span className="ha-hide-sm">Exit</span>
      </Link>
    </>
  );
  const live = phase === "question" || phase === "reveal" || phase === "leaderboard";

  const endButton = phase !== "finished" && phase !== "connecting" && (
    <button type="button" onClick={() => setConfirmEnd(true)} className="ha-btn ha-btn-danger" aria-label="End game">
      <IconStop size={18} />
      <span className="ha-btn-label-xs">End game</span>
    </button>
  );

  if (error) {
    return (
      <HootStage right={right} bodyClassName="ha-center" as="div" present>
        <div className="ha-panel ha-result ha-result-bad">
          <p className="text-lg font-bold">{error}</p>
          <Link href="/admin/hootarena" className="ha-btn ha-btn-outline mt-2">
            <IconArrowLeft />
            Back to HootArena
          </Link>
        </div>
      </HootStage>
    );
  }

  let body: React.ReactNode = null;

  if (phase === "connecting") {
    body = (
      <div className="flex flex-1 flex-col items-center justify-center gap-3" role="status">
        <span className="ha-spinner" style={{ width: "2.5rem", height: "2.5rem", borderWidth: 4, color: "var(--ha-violet)" }} />
        <p className="ha-lead">Connecting...</p>
      </div>
    );
  }

  if (phase === "lobby") {
    const canStart = totalQuestions > 0 && players.length > 0;
    body = (
      <div className="ha-hlobby">
        <section className="ha-panel ha-panel-glow ha-hlobby-join" aria-label="How to join">
          <div className="ha-hlobby-pin flex min-w-0 flex-col gap-3">
            <div className="min-w-0">
              <p className="ha-label">Hosting</p>
              <h1 className="ha-h2" style={{ overflowWrap: "anywhere", fontSize: "clamp(1.1rem, min(3.4vw, 4.4vh), 2.4rem)" }}>
                {title}
              </h1>
              <p className="ha-hlobby-meta ha-muted mt-1 text-sm font-semibold">
                {totalQuestions} question{totalQuestions === 1 ? "" : "s"} · Hosted by {hostName}
              </p>
            </div>
            <div>
              <p className="ha-label">Game PIN</p>
              <p className="ha-pin ha-accent mt-1" aria-label={`Game PIN ${pin.split("").join(" ")}`}>
                {pin}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <CopyButton value={pin} label="PIN" className="ha-ghost-btn">
                <IconCopy size={18} />
                Copy PIN
              </CopyButton>
              <CopyButton value={joinUrl} label="join link" className="ha-ghost-btn">
                <IconLink size={18} />
                Copy join link
              </CopyButton>
            </div>
            <a href={joinUrl} className="ha-url" target="_blank" rel="noreferrer">
              {joinUrl.replace(/^https?:\/\//, "")}
            </a>
          </div>
          <figure className="flex flex-col items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL generated server-side */}
            <img src={qrDataUrl} alt={`QR code to join ${title}`} className="ha-qr" width={240} height={240} />
            <figcaption className="ha-muted text-sm font-semibold">Scan to join</figcaption>
          </figure>
        </section>

        <section className="ha-panel ha-hlobby-players" aria-label="Players">
          <div className="ha-panel-head">
            <span className="ha-count-icon">
              <IconUsers size={22} />
            </span>
            <span>
              <span className="block text-3xl font-extrabold ha-num" aria-live="polite">
                {players.length}
              </span>
              <span className="ha-muted block text-sm font-semibold">player{players.length === 1 ? "" : "s"} joined</span>
            </span>
          </div>
          {players.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
              <span className="ha-spinner" style={{ width: "2rem", height: "2rem", borderWidth: 3, color: "var(--ha-violet)" }} aria-hidden />
              <p className="font-bold">Waiting for players...</p>
              <p className="ha-muted text-sm">Students join with the PIN or by scanning the QR code - no account needed.</p>
            </div>
          ) : (
            <ul className="ha-player-chips ha-scroll" style={{ flex: 1 }}>
              {players.map((p) => (
                <li key={p.playerId} className="ha-player-chip">
                  <Avatar name={p.username} />
                  <span>{p.username}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="ha-bar ha-hlobby-bar">
          <button type="button" onClick={() => send("host:start")} disabled={!canStart || pending} className="ha-btn ha-btn-primary ha-btn-lg ha-bar-main">
            <IconPlay size={22} />
            Start game
          </button>
          {endButton}
          {totalQuestions === 0 && <p className="w-full text-center text-sm font-semibold" style={{ color: "var(--ha-red)" }}>Add at least one question first.</p>}
          {players.length === 0 && totalQuestions > 0 && <p className="ha-muted w-full text-center text-sm">Waiting for at least one player to join.</p>}
        </div>
      </div>
    );
  }

  if (phase === "question" && question) {
    const pct = roundTotalPlayers > 0 ? Math.round((answeredCount / roundTotalPlayers) * 100) : 0;
    body = (
      <div className="ha-hq">
        <div className="ha-panel ha-hq-info">
          <span className="ha-count-icon ha-hide-sm">
            <IconGamepad size={22} />
          </span>
          <span className="ha-hq-title min-w-0 flex-1">
            <span className="block truncate text-lg font-bold">{title}</span>
            <span className="ha-muted block text-sm">Hosted by {hostName}</span>
          </span>
          <span className="flex flex-col items-center gap-1.5">
            <span className="font-semibold">
              Question <b>{question.index + 1}</b> of {question.total}
            </span>
            <QuestionProgress index={question.index} total={question.total} />
          </span>
          <span className="flex flex-1 items-center justify-end gap-2">
            <IconUsers size={22} />
            <span>
              <b className="block text-2xl leading-none ha-num">{roundTotalPlayers}</b>
              <span className="ha-muted text-sm">players</span>
            </span>
          </span>
        </div>

        <div className="ha-hq-main">
          <section className="ha-panel ha-panel-glow ha-hq-card">
            <div className="ha-hq-qwrap ha-scroll">
              <span className="ha-qtag">Question {question.index + 1}</span>
              <h1 className={`ha-hq-qtext ${question.text.length > 110 ? "ha-hq-qtext-long" : ""}`}>{question.text}</h1>
              {question.type === "MULTIPLE_CHOICE" && <span className="ha-muted text-sm font-semibold">More than one answer can be correct</span>}
            </div>
            {/* Plain tiles, identical styling for every option: nothing here hints at the correct one before the reveal. */}
            <div className={`ha-answers ${question.options.some((o) => o.text.length > 60) ? "ha-answers-stack" : ""}`}>
              {question.options.map((opt, i) => (
                <div key={opt.id} className="ha-answer">
                  <span className="ha-answer-letter" aria-hidden>
                    {LETTERS[i]}
                  </span>
                  <span className="ha-answer-text">{opt.text}</span>
                </div>
              ))}
            </div>
          </section>

          <aside className="ha-hq-side">
            <div className="ha-panel ha-hq-timer">
              <TimerRing timeLeft={timeLeft} total={question.timeLimitSec} size="var(--ha-host-timer)" stroke={8} />
            </div>
            <div className="ha-panel ha-hq-resp">
              <div className="ha-panel-head">
                <IconBars size={20} />
                <span>Responses</span>
                <b className="ml-auto text-2xl ha-num">
                  {answeredCount} / {roundTotalPlayers}
                </b>
              </div>
              <div className="ha-meter" aria-hidden>
                <span style={{ width: `${pct}%` }} />
              </div>
              <p className="flex justify-between text-sm font-semibold">
                <span className="ha-num" aria-live="polite">
                  {answeredCount}/{roundTotalPlayers} answered
                </span>
                <span className="ha-muted ha-num">{pct}%</span>
              </p>
              <p className="ha-muted text-xs ha-hide-short">The answer breakdown appears after you reveal the answer.</p>
            </div>
          </aside>
        </div>

        <div className="ha-bar">
          <button type="button" onClick={() => send("host:next")} disabled={pending} className="ha-btn ha-btn-primary ha-btn-lg ha-bar-main">
            <IconEye size={22} />
            Reveal answer
          </button>
          {endButton}
        </div>
      </div>
    );
  }

  if (phase === "reveal" && reveal) {
    const answered = reveal.answeredCount;
    const correct = Math.min(reveal.correctCount ?? 0, answered);
    const incorrect = Math.max(0, answered - correct);
    const correctPct = answered > 0 ? Math.round((correct / answered) * 100) : 0;
    const r = 42;
    const c = 2 * Math.PI * r;
    const qIndex = question?.questionId === reveal.questionId ? question.index : null;
    body = (
      <div className="ha-rv">
        <div className="ha-rv-head">
          <h1 className="ha-h2">
            Answer <span className="ha-accent">Revealed!</span>
          </h1>
          {qIndex !== null && (
            <div className="flex items-center gap-3">
              <span className="font-semibold">
                Question {qIndex + 1} of {questionTotal}
              </span>
              <QuestionProgress index={qIndex} total={questionTotal} />
            </div>
          )}
        </div>

        <div className="ha-rv-main">
          <section className="ha-panel ha-panel-glow ha-rv-card">
            <span className="ha-qtag" style={{ alignSelf: "flex-start" }}>
              <IconQuestion size={14} />
              &nbsp;Question
            </span>
            <h2 className="ha-rv-q">{reveal.text}</h2>
            <div className="ha-rv-options ha-scroll">
              {reveal.options.map((opt, i) => (
                <div
                  key={opt.optionId}
                  className={`ha-answer ha-answer-reveal ${opt.isCorrect ? "ha-answer-correct" : "ha-answer-wrong"}`}
                  style={{ animationDelay: opt.isCorrect ? "0.5s" : undefined }}
                >
                  <span className="ha-answer-bar" style={{ width: `${opt.percentage}%` }} aria-hidden />
                  <span className="ha-answer-letter" aria-hidden>
                    {opt.isCorrect ? <IconCheck size={18} /> : LETTERS[i]}
                  </span>
                  <span className="ha-answer-text">
                    {opt.text}
                    {opt.isCorrect && <span className="ha-correct-badge">Correct</span>}
                  </span>
                  <span className="ha-answer-stat ha-num">
                    {opt.count} {opt.count === 1 ? "student" : "students"} · {opt.percentage}%
                  </span>
                </div>
              ))}
            </div>
          </section>

          <aside className="ha-panel ha-rv-stats" aria-label="Results">
            <div className="ha-panel-head">
              <IconUsers size={20} />
              <span>Results</span>
            </div>
            <div className="ha-donut">
              <svg viewBox="0 0 100 100" aria-hidden>
                <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(139,92,246,.18)" strokeWidth="10" />
                <circle
                  cx="50"
                  cy="50"
                  r={r}
                  fill="none"
                  stroke="var(--ha-green)"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={c}
                  strokeDashoffset={c * (1 - (answered > 0 ? correct / answered : 0))}
                />
              </svg>
              <span className="ha-donut-c">
                <b className="ha-num">{answered}</b>
                <span>answered</span>
              </span>
            </div>
            <div className="ha-legend">
              <div className="ha-legend-row">
                <span className="ha-legend-dot" style={{ background: "var(--ha-green)" }} />
                Correct
                <b>
                  {correct} <span className="ha-muted font-semibold">({correctPct}%)</span>
                </b>
              </div>
              <div className="ha-legend-row">
                <span className="ha-legend-dot" style={{ background: "var(--ha-violet)" }} />
                Incorrect
                <b>
                  {incorrect} <span className="ha-muted font-semibold">({answered > 0 ? 100 - correctPct : 0}%)</span>
                </b>
              </div>
              <p className="ha-muted mt-1 text-sm font-semibold ha-num">
                {reveal.answeredCount}/{reveal.totalPlayers} answered
                {reveal.unansweredCount > 0 && <> · {reveal.unansweredCount} not answered</>}
              </p>
            </div>
          </aside>
        </div>

        <div className="ha-bar">
          <button type="button" onClick={() => send("host:next")} disabled={pending} className="ha-btn ha-btn-primary ha-btn-lg ha-bar-main">
            <IconTrophy size={22} />
            Show leaderboard
          </button>
          {endButton}
        </div>
      </div>
    );
  }

  if (phase === "leaderboard" && board) {
    const entries = board.leaderboard;
    body = (
      <div className="ha-lb">
        <div className="ha-lb-head">
          <div className="min-w-0">
            <h1 className="ha-h2">
              <span className="ha-accent">HootArena</span> Leaderboard
            </h1>
            <p className="ha-muted truncate font-semibold">
              {title}
              {question && (
                <>
                  {" "}
                  · After question {question.index + 1} of {questionTotal}
                </>
              )}
            </p>
          </div>
          <span className="ha-chip">
            <IconUsers size={18} />
            <span className="font-bold ha-num">
              {entries.length} player{entries.length === 1 ? "" : "s"}
            </span>
          </span>
        </div>

        {entries.length > 0 ? (
          <Podium entries={entries.map((e) => ({ key: e.playerId, name: e.username, score: e.score, badge: <RankDelta delta={deltas.get(e.playerId)} /> }))} />
        ) : (
          <p className="ha-muted text-center">No players in this game.</p>
        )}

        <RankList entries={entries} deltas={deltas} from={3} />

        <div className="ha-bar">
          <button type="button" onClick={() => send("host:next")} disabled={pending} className="ha-btn ha-btn-primary ha-btn-lg ha-bar-main">
            {isLastQuestion ? (
              <>
                <IconTrophy size={22} />
                Finish game
              </>
            ) : (
              <>
                Next question
                <IconArrowRight size={22} />
              </>
            )}
          </button>
          {endButton}
        </div>
      </div>
    );
  }

  if (phase === "finished" && board) {
    const entries = board.leaderboard;
    const winner = entries[0];
    const answeredQuestions = question ? question.index + 1 : null;
    body = (
      <div className="ha-final">
        <Confetti />
        <span className="ha-glow-burst" aria-hidden />
        <div className="ha-final-head">
          <h1 className="ha-h1">
            Game <span className="ha-accent">Over!</span>
          </h1>
          <p className="ha-lead mt-1">
            Final results
            {winner && (
              <>
                {" "}
                · <span className="ha-gold-text font-extrabold">{winner.username}</span> wins with {winner.score.toLocaleString()} points
              </>
            )}
          </p>
        </div>

        <div className="ha-final-mid">
          <section className="ha-panel ha-final-summary" aria-label="Game summary">
            <p className="truncate text-lg font-extrabold">{title}</p>
            <dl>
              <dt>
                <IconCalendar size={16} />
                Date
              </dt>
              <dd>{new Date().toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</dd>
              <dt>
                <IconUsers size={16} />
                Players
              </dt>
              <dd>{entries.length}</dd>
              <dt>
                <IconQuestion size={16} />
                Questions
              </dt>
              <dd>
                {answeredQuestions !== null && answeredQuestions < totalQuestions ? `${answeredQuestions} / ${totalQuestions}` : totalQuestions}
              </dd>
              {winner && (
                <>
                  <dt>
                    <IconTrophy size={16} />
                    Top score
                  </dt>
                  <dd>{winner.score.toLocaleString()}</dd>
                </>
              )}
            </dl>
          </section>

          <div className="flex min-w-0 flex-col items-center">
            {entries.length > 0 ? (
              <Podium entries={entries.map((e) => ({ key: e.playerId, name: e.username, score: e.score }))} />
            ) : (
              <p className="ha-muted">No players joined this game.</p>
            )}
          </div>

          <section className="ha-panel ha-final-summary" aria-label="Winner">
            <p className="ha-label">Winner</p>
            {winner ? (
              <div className="mt-3 flex items-center gap-3">
                <span className="ha-winner-crown">
                  <Crown size={44} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-xl font-extrabold">{winner.username}</span>
                  <span className="ha-gold-text font-extrabold ha-num">{winner.score.toLocaleString()} points</span>
                </span>
              </div>
            ) : (
              <p className="ha-muted mt-2">No winner - nobody played.</p>
            )}
            {entries.length > 1 && (
              <p className="ha-muted mt-4 text-sm">
                Runner-up: <b style={{ color: "var(--ha-ink)" }}>{entries[1].username}</b> · {entries[1].score.toLocaleString()}
              </p>
            )}
          </section>
        </div>

        <RankList entries={entries} deltas={deltas} from={3} />

        <div className="ha-bar">
          <Link href="/admin/hootarena" className="ha-btn ha-btn-primary ha-btn-lg ha-bar-main">
            <IconGamepad size={22} />
            Return to HootArena
          </Link>
          {/* The game is already FINISHED in the database when this screen
              appears (finishHootGame writes it before emitting), so this
              session's Academic Report is ready to download. */}
          <ReportDownloadButton
            href={`/admin/hootarena/${gameId}/report`}
            label="Session Report"
            ariaLabel="Download session report (PDF)"
            className="ha-btn ha-btn-outline ha-btn-lg"
            iconClassName="h-[22px] w-[22px]"
            align="center"
          />
        </div>
      </div>
    );
  }

  return (
    <HootStage live={live} right={right} as="div" decor={phase !== "question"} present>
      <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      <ConfirmDialog
        open={confirmEnd}
        title="End this game now?"
        message="Every player is moved to the final results immediately. This can't be undone."
        confirmLabel="End game"
        onConfirm={endGame}
        onCancel={onCancelEnd}
      />
    </HootStage>
  );
}

function RankDelta({ delta }: { delta: number | undefined }) {
  if (delta === undefined) return null;
  if (delta === 0)
    return (
      <span className="ha-delta ha-delta-same" aria-label="Rank unchanged">
        –
      </span>
    );
  return delta > 0 ? (
    <span className="ha-delta ha-delta-up" aria-label={`Up ${delta}`}>
      ↑ {delta}
    </span>
  ) : (
    <span className="ha-delta ha-delta-down" aria-label={`Down ${-delta}`}>
      ↓ {-delta}
    </span>
  );
}

/** Ranks below the podium, in their own scroll container so the podium and controls stay on screen. */
function RankList({ entries, deltas, from }: { entries: HootLeaderboardEntry[]; deltas: Map<string, number>; from: number }) {
  const rest = entries.slice(from);
  if (rest.length === 0) return <div aria-hidden />;
  return (
    <section className="ha-panel ha-lb-list" aria-label="More rankings">
      <ol className="ha-ranks ha-scroll" style={{ flex: 1 }} start={from + 1}>
        {rest.map((e, i) => (
          <li key={e.playerId} className="ha-rank" style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }}>
            <span className="ha-rank-n">{from + i + 1}</span>
            <Avatar name={e.username} />
            <span className="ha-rank-name">{e.username}</span>
            <span className="ha-rank-score">{e.score.toLocaleString()}</span>
            <RankDelta delta={deltas.get(e.playerId)} />
          </li>
        ))}
      </ol>
    </section>
  );
}
