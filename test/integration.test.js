"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createServer } = require("../server/index");
const { io: connect } = require("socket.io-client");

const ACK_MS = 2500;

function emitAck(socket, event, payload = {}, ms = ACK_MS) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); } };
    socket.emit(event, payload, finish);
    setTimeout(() => finish({ timeout: true, event }), ms);
  });
}

function waitFor(socket, event, ms = ACK_MS) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); } };
    socket.once(event, finish);
    setTimeout(() => finish(null), ms);
  });
}

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const socket = connect(url, { transports: ["websocket"], reconnection: false });
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
}

async function withServer(fn) {
  const server = createServer({ port: 0 });
  const info = await server.start();
  const url = `http://127.0.0.1:${info.port}`;
  const sockets = [];
  const join = async () => { const s = await connectClient(url); sockets.push(s); return s; };
  try {
    await fn({ url, server, join, sockets });
  } finally {
    sockets.forEach((s) => s.disconnect());
    await server.stop();
  }
}

async function createRoom(join) {
  const host = await join();
  const created = await emitAck(host, "host:create", {});
  assert.equal(created.ok, true);
  return { host, created, roomId: created.roomId, hostToken: created.hostToken };
}

test("integración: join en lobby, cola de espera, rotación de líder y rejoin en espera", async () => {
  await withServer(async ({ join }) => {
    const { host, roomId } = await createRoom(join);

    const active = [];
    for (let i = 1; i <= 7; i++) {
      const player = await join();
      const res = await emitAck(player, "player:join", { roomId, name: `P${i}` });
      assert.equal(res.ok, true);
      assert.equal(res.waiting, false);
      active.push({ socket: player, ...res });
    }

    const waiterSocket = await join();
    const joined = await emitAck(waiterSocket, "player:join", { roomId, name: "COLA" });
    assert.equal(joined.ok, true);
    assert.equal(joined.waiting, true);
    assert.equal(joined.position, 1);
    assert.equal(joined.state.players.length, 8);
    assert.equal(joined.state.waiting.length, 1);

    const started = await emitAck(host, "host:turnStart", { cardId: 1 });
    assert.equal(started.ok, true);
    const firstLeader = started.state.leaderId;

    const resolved = await emitAck(host, "host:turnResolve", { result: "armed" });
    assert.equal(resolved.ok, true);
    assert.equal(resolved.state.phase, "resolved");
    assert.equal(resolved.state.waiting.length, 1); // no hay plaza libre: sigue en cola
    assert.equal(resolved.state.players.length, 8);

    const rejoined = await emitAck(waiterSocket, "player:rejoin", { roomId, token: joined.token });
    assert.equal(rejoined.ok, true);
    assert.equal(rejoined.waiting, true);
    assert.equal(rejoined.position, 1);
    assert.equal(rejoined.playerId, joined.playerId);

    assert.notEqual(resolved.state.leaderId, firstLeader);
    assert.ok(resolved.state.players.some((p) => p.id === resolved.state.leaderId && p.connected));
  });
});

test("integración: kick solo en lobby, token invalidado y expulsión desde la espera", async () => {
  await withServer(async ({ join }) => {
    const { host, roomId } = await createRoom(join);

    const players = [];
    for (let i = 1; i <= 7; i++) {
      const socket = await join();
      const res = await emitAck(socket, "player:join", { roomId, name: `P${i}` });
      players.push({ socket, ...res });
    }

    const waiterSocket = await join();
    const waiterRes = await emitAck(waiterSocket, "player:join", { roomId, name: "COLA" });
    assert.equal(waiterRes.waiting, true);

    const waiterKicked = waitFor(waiterSocket, "player:kicked");
    const kickedWaiter = await emitAck(host, "host:kickPlayer", { playerId: waiterRes.playerId });
    assert.equal(kickedWaiter.ok, true);
    assert.ok(await waiterKicked, "el esperador debe recibir player:kicked");
    assert.equal((await emitAck(waiterSocket, "player:rejoin", { roomId, token: waiterRes.token })).ok, false);

    const victim = players[5];
    const victimKicked = waitFor(victim.socket, "player:kicked");
    const kicked = await emitAck(host, "host:kickPlayer", { playerId: victim.playerId });
    assert.equal(kicked.ok, true);
    assert.ok(await victimKicked);
    assert.equal((await emitAck(victim.socket, "player:rejoin", { roomId, token: victim.token })).ok, false);

    const started = await emitAck(host, "host:turnStart", { cardId: 2 });
    assert.equal(started.ok, true);
    const notLobby = await emitAck(host, "host:kickPlayer", { playerId: players[0].playerId });
    assert.equal(notLobby.ok, false);
    assert.equal(notLobby.error, "not_lobby");
  });
});

test("integración: cesión de host conserva identidad, hereda liderato e invalida el token anterior", async () => {
  await withServer(async ({ join }) => {
    const { host, roomId, hostToken } = await createRoom(join);

    const targetSocket = await join();
    const target = await emitAck(targetSocket, "player:join", { roomId, name: "NUEVO HOST" });
    assert.equal(target.ok, true);

    const revokedEvent = waitFor(host, "host:revoked");
    const grantedEvent = waitFor(targetSocket, "host:granted");
    const transferred = await emitAck(host, "host:transfer", { targetPlayerId: target.playerId });
    assert.equal(transferred.ok, true);
    assert.notEqual(transferred.hostToken, hostToken);

    const revoked = await revokedEvent;
    const granted = await grantedEvent;
    assert.ok(revoked, "el host saliente debe recibir host:revoked");
    assert.ok(granted, "el destino debe recibir host:granted");
    assert.match(granted.link, new RegExp(`hostToken=${transferred.hostToken}`));

    assert.equal(transferred.state.hostPlayerId, target.playerId);
    assert.equal(transferred.state.leaderId, target.playerId);
    const newHostPlayer = transferred.state.players.find((p) => p.id === target.playerId);
    assert.equal(newHostPlayer.name, "NUEVO HOST");

    const oldRejoin = await emitAck(host, "host:rejoin", { roomId, hostToken });
    assert.equal(oldRejoin.ok, false);

    const replacedEvent = waitFor(targetSocket, "player:replaced");
    const newHostScreen = await join();
    const rejoin = await emitAck(newHostScreen, "host:rejoin", { roomId, hostToken: transferred.hostToken });
    assert.equal(rejoin.ok, true);
    assert.equal(rejoin.playerId, target.playerId);
    assert.ok(await replacedEvent, "el controlador anterior debe recibir player:replaced");

    const started = await emitAck(newHostScreen, "host:turnStart", { cardId: 3 });
    assert.equal(started.ok, true);
    assert.equal(started.state.phase, "building");
  });
});

test("integración: el esperador conserva su lugar al desconectarse y se promueve al liberar plaza", async () => {
  await withServer(async ({ join, server }) => {
    const { host, roomId } = await createRoom(join);

    for (let i = 1; i <= 7; i++) {
      const socket = await join();
      const res = await emitAck(socket, "player:join", { roomId, name: `P${i}` });
      assert.equal(res.waiting, false);
    }

    const waiterSocket = await join();
    const joined = await emitAck(waiterSocket, "player:join", { roomId, name: "COLA" });
    assert.equal(joined.waiting, true);

    waiterSocket.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 60));

    const backSocket = await join();
    const back = await emitAck(backSocket, "player:rejoin", { roomId, token: joined.token });
    assert.equal(back.ok, true);
    assert.equal(back.waiting, true);
    assert.equal(back.playerId, joined.playerId);
    assert.equal(back.position, 1);

    const promotedEvent = waitFor(backSocket, "player:promoted");
    const victim = back.state.players.find((p) => p.id !== back.state.hostPlayerId);
    const kicked = await emitAck(host, "host:kickPlayer", { playerId: victim.id });
    assert.equal(kicked.ok, true);
    const after = server.rooms.get(roomId).snapshot();
    assert.equal(after.waiting.length, 0);
    assert.equal(after.players.length, 8);
    assert.ok(await promotedEvent, "el esperador reconectado debe ser promovido al liberarse la plaza");
  });
});

test("integración: solo el líder gira, para y resuelve; el host no líder recibe not_leader", async () => {
  await withServer(async ({ url, join }) => {
    const { host, roomId } = await createRoom(join);
    const player = await join();
    const joined = await emitAck(player, "player:join", { roomId, name: "LIDER" });
    assert.equal(joined.ok, true);

    // El host es líder al crear: resuelve y el liderato pasa al jugador.
    const first = await emitAck(host, "host:turnStart", {});
    const hostLeaderId = first.state.leaderId;
    await emitAck(host, "host:turnResolve", { result: "failed" });

    const deniedSpin = await emitAck(host, "leader:spin", {});
    assert.equal(deniedSpin.ok, false);
    assert.equal(deniedSpin.error, "not_leader");
    const deniedHostLegacy = await emitAck(host, "host:turnStart", {});
    assert.equal(deniedHostLegacy.error, "not_leader");

    const startedEvent = waitFor(host, "turn:started");
    const started = await emitAck(player, "leader:spin", {});
    assert.equal(started.ok, true);
    assert.ok(started.state.turn.cardId >= 1 && started.state.turn.cardId <= 28);
    assert.ok(started.state.turn.duration >= 15 && started.state.turn.duration <= 25);
    assert.ok(started.state.turn.faceIndex >= 0 && started.state.turn.faceIndex <= 5);
    const seenByHost = await startedEvent;
    assert.equal(seenByHost.turn.cardId, started.state.turn.cardId);
    assert.equal(seenByHost.turn.duration, started.state.turn.duration);
    assert.equal(seenByHost.turn.faceIndex, started.state.turn.faceIndex);

    const deniedStop = await emitAck(host, "leader:stop", {});
    assert.equal(deniedStop.error, "not_leader");

    const stoppedEvent = waitFor(host, "turn:stopped");
    const stopped = await emitAck(player, "leader:stop", {});
    assert.equal(stopped.ok, true);
    assert.ok(await stoppedEvent, "todos ven el reloj detenido");

    const resolvedEvent = waitFor(host, "turn:resolved");
    const resolved = await emitAck(player, "leader:resolve", { result: "armed" });
    const seenResult = await resolvedEvent;
    assert.equal(resolved.ok, true);
    assert.equal(seenResult.outcome.result, resolved.outcome.result);
    assert.equal(seenResult.outcome.reactorLevel, resolved.outcome.reactorLevel);
    assert.equal(resolved.state.leaderId, hostLeaderId);
  });
});

test("integración: timeout del líder resuelve como fallo automáticamente", async () => {
  await withServer(async ({ join }) => {
    const { host, roomId } = await createRoom(join);
    const player = await join();
    await emitAck(player, "player:join", { roomId, name: "P1" });
    await emitAck(host, "host:turnStart", {});
    await emitAck(host, "host:turnResolve", { result: "failed" });

    const spin = await emitAck(player, "leader:spin", {});
    assert.equal(spin.ok, true);
    const resolvedEvent = waitFor(host, "turn:resolved");
    const stopped = await emitAck(player, "leader:stop", { reason: "timeout" });
    const resolved = await resolvedEvent;
    assert.equal(stopped.ok, true);
    assert.equal(stopped.outcome.result, "failed");
    assert.equal(stopped.outcome.timeout, true);
    assert.equal(resolved.outcome.result, "failed");
  });
});

test("integración: / y /control sirven exactamente la misma interfaz", async () => {
  await withServer(async ({ url }) => {
    const [root, control] = await Promise.all([
      fetch(`${url}/`).then((r) => r.text()),
      fetch(`${url}/control`).then((r) => r.text())
    ]);
    assert.equal(root, control);
    assert.ok(root.includes('id="phyJoinScreen"'));
    assert.ok(root.includes('js/phygital/session.js'));
    assert.ok(!root.includes("js/phygital/controller.js"));
  });
});

test("integración: el host crea la sala con el nombre escrito en la pantalla inicial", async () => {
  await withServer(async ({ join }) => {
    const host = await join();
    const created = await emitAck(host, "host:create", { name: "  NÚCLEO   FRÍO  " });
    assert.equal(created.ok, true);
    assert.equal(created.state.players[0].name, "NÚCLEO FRÍO");
    assert.equal(created.state.leaderId, created.playerId);
  });
});

test("integración: el QR no bloquea el ack y llega a host y jugadores", async () => {
  await withServer(async ({ join }) => {
    const host = await join();
    const qrEvent = waitFor(host, "host:qr");
    const broadcast = waitFor(host, "room:qr");
    const created = await emitAck(host, "host:create", { name: "QR" });
    assert.equal(created.ok, true);
    assert.equal(created.qr, ""); // primera sala: el ack no se bloquea generando el QR

    const seen = await qrEvent;
    const seenBroadcast = await broadcast;
    assert.equal(seen.roomId, created.roomId);
    assert.match(seen.qr, /^data:image\/png;base64,/);
    assert.ok(seen.url.includes(`/control?room=${created.roomId}&join=1`));
    assert.equal(seenBroadcast.qr, seen.qr);

    // Un jugador que entra después recibe el QR en su ack (y puede mostrarlo).
    const player = await join();
    const joined = await emitAck(player, "player:join", { roomId: created.roomId, name: "P-QR" });
    assert.equal(joined.ok, true);
    assert.equal(joined.qr, seen.qr);
    assert.equal(joined.url, seen.url);

    // En rejoin la caché ya existe: el ack trae el QR y además se reenvía.
    const cachedEvent = waitFor(host, "host:qr");
    const rejoined = await emitAck(host, "host:rejoin", {
      roomId: created.roomId, hostToken: created.hostToken
    });
    assert.equal(rejoined.ok, true);
    assert.equal(rejoined.qr, seen.qr);
    const cached = await cachedEvent;
    assert.equal(cached.qr, seen.qr);
  });
});

test("integración: solo el host puede reiniciar el reactor", async () => {
  await withServer(async ({ join }) => {
    const { host, roomId } = await createRoom(join);
    const player = await join();
    await emitAck(player, "player:join", { roomId, name: "P1" });

    const denied = await emitAck(player, "host:reset", {});
    assert.equal(denied.ok, false);
    assert.equal(denied.error, "not_host");

    const resetEvent = waitFor(player, "room:reset");
    const reset = await emitAck(host, "host:reset", {});
    const seen = await resetEvent;
    assert.equal(reset.ok, true);
    assert.equal(seen.state.reactor.level, reset.state.reactor.level);
    assert.equal(seen.state.phase, "lobby");
  });
});

test("integración: cubos se toman, se mueven en vivo y se sueltan", async () => {
  await withServer(async ({ join }) => {
    const { host, roomId } = await createRoom(join);
    const player = await join();
    const joined = await emitAck(player, "player:join", { roomId, name: "P1" });
    assert.equal(joined.ok, true);

    const spun = await emitAck(host, "leader:spin", {});
    assert.equal(spun.ok, true);
    const cube = spun.state.cubes[0];

    const grabbedEvent = waitFor(player, "cube:grabbed");
    const grabbed = await emitAck(host, "cube:grab", { cubeId: cube.id });
    const seenGrab = await grabbedEvent;
    assert.equal(grabbed.ok, true);
    assert.equal(seenGrab.playerId, grabbed.state.players[0].id);
    assert.equal(seenGrab.state.cubes.find((c) => c.id === cube.id).heldBy, grabbed.state.players[0].id);

    const denied = await emitAck(player, "cube:grab", { cubeId: cube.id });
    assert.equal(denied.ok, false);
    assert.equal(denied.error, "cube_unavailable");

    const movedEvent = waitFor(player, "cube:moved");
    const moved = await emitAck(host, "cube:move", { cubeId: cube.id, x: 0.42, y: 0.35 });
    const seenMove = await movedEvent;
    assert.equal(moved.ok, true);
    assert.equal(seenMove.x, 0.42);
    assert.equal(seenMove.y, 0.35);

    const releasedEvent = waitFor(player, "cube:released");
    const released = await emitAck(host, "cube:release", { cubeId: cube.id, x: 0.42, y: 0.35 });
    const seenRelease = await releasedEvent;
    assert.equal(released.ok, true);
    assert.equal(seenRelease.state.cubes.find((c) => c.id === cube.id).heldBy, null);
    assert.equal(seenRelease.x, 0.42);
  });
});

test("integración: solapar al soltar devuelve el cubo a la bandeja sin emitir movimiento", async () => {
  await withServer(async ({ join }) => {
    const { host, roomId } = await createRoom(join);
    const player = await join();
    await emitAck(player, "player:join", { roomId, name: "P1" });

    const spun = await emitAck(host, "leader:spin", {});
    const cube = spun.state.cubes[0];
    const other = spun.state.cubes[1];
    let moves = 0;
    player.on("cube:moved", () => { moves++; });

    await emitAck(host, "cube:grab", { cubeId: cube.id });
    const rejected = await emitAck(host, "cube:move", { cubeId: cube.id, x: other.x, y: other.y });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error, "move_rejected");

    await emitAck(host, "cube:move", { cubeId: cube.id, x: 0.35, y: 0.35 });
    const releasedEvent = waitFor(player, "cube:released");
    const released = await emitAck(host, "cube:release", { cubeId: cube.id, x: other.x, y: other.y });
    const seenRelease = await releasedEvent;
    assert.equal(released.ok, true);
    assert.equal(seenRelease.x, cube.x);
    assert.equal(seenRelease.y, cube.y);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(moves, 1, "solo el movimiento válido se difunde");
  });
});

test("integración: agotar el mazo termina la partida y el host puede reiniciar", async () => {
  await withServer(async ({ join, server }) => {
    const { host, roomId } = await createRoom(join);
    const player = await join();
    await emitAck(player, "player:join", { roomId, name: "P1" });

    server.rooms.get(roomId).deck = [];
    const overEvent = waitFor(player, "game:over");
    const denied = await emitAck(host, "leader:spin", {});
    const seen = await overEvent;
    assert.equal(denied.ok, false);
    assert.equal(denied.error, "deck_empty");
    assert.equal(seen.reason, "deck_empty");
    assert.equal(seen.state.phase, "gameover");

    const reset = await emitAck(host, "host:reset", {});
    assert.equal(reset.ok, true);
    assert.equal(reset.state.cardsLeft, 28);
    assert.equal(reset.state.phase, "lobby");
  });
});