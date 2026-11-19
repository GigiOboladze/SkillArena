// QA: malformed / hostile Socket.IO traffic must never crash or wedge the server.
import { io } from "socket.io-client";
import { prisma, check, assert, finish, BASE } from "./qa-lib.mjs";
const alive = async () => { const r = await fetch(BASE + "/login").catch(() => null); return r?.status === 200; };
const conn = (ns) => new Promise((res, rej) => { const s = io(BASE + ns, { path: "/socket.io", transports: ["websocket"], forceNew: true, reconnection: false }); s.on("connect", () => res(s)); s.on("connect_error", rej); setTimeout(() => rej(new Error("connect timeout")), 5000); });
const game = await prisma.hootGame.findFirst({ where: { status: "LOBBY" } });
const player = game ? await prisma.hootPlayer.findFirst({ where: { gameId: game.id } }) : null;
const hw = await prisma.homework.findFirst({ where: { mode: "LIVE" } });
const cases = [
  ["/hootarena", "player:join", [{ gameId: game?.id, playerId: player?.id, clientToken: player?.clientToken }]], // valid creds, NO ack
  ["/hootarena", "player:join", [{ gameId: "x", playerId: "y", clientToken: "z" }]], // bad creds, no ack
  ["/hootarena", "player:join", [null]],
  ["/hootarena", "player:join", ["string-payload", 42]],
  ["/hootarena", "host:join", [{ gameId: game?.id }]], // no ack, no cookie
  ["/hootarena", "host:join", [undefined]],
  ["/hootarena", "player:answer", [{ gameId: game?.id, questionId: "q", selectedOptionIds: "not-an-array" }]],
  ["/hootarena", "player:answer", [null]],
  ["/hootarena", "host:start", [null]], ["/hootarena", "host:next", [{}]], ["/hootarena", "host:end", ["x"]],
  ["/", "lobby:join", [{ homeworkId: hw?.id, studentId: "x", clientToken: "y" }]],
  ["/", "lobby:join", [null]],
  ["/", "host:join", [{ homeworkId: hw?.id }]],
  ["/", "host:join", [null]],
  ["/", "student:answer", [null]], ["/", "host:next", [null]], ["/", "host:start", [null]],
];
for (const [ns, ev, args] of cases) {
  await check(`server survives ${ns} "${ev}" with ${JSON.stringify(args).slice(0, 60)} (no ack)`, async () => {
    const s = await conn(ns);
    s.emit(ev, ...args);
    await new Promise((r) => setTimeout(r, 700));
    s.disconnect();
    assert(await alive(), "HTTP server no longer responding after this event");
  });
}
await check("server still serves sockets normally after the abuse burst", async () => { const s = await conn("/hootarena"); s.disconnect(); assert(await alive(), "down"); });
await finish();
