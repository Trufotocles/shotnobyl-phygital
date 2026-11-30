"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Room } = require("../server/game/room");

function roomWithPlayers(count = 2) {
  const room = new Room("TEST", "host-token");
  const players = [];
  for (let i = 0; i < count; i++) {
    const result = room.addPlayer({ name: `Jugador ${i + 1}`, socketId: `socket-${i + 1}` });
    players.push(result.player);
  }
  return { room, players };
}

test("admite hasta 8 jugadores y pone al noveno en espera", () => {
  const { room } = roomWithPlayers(8);
  assert.equal(room.players.size, 8);
  const ninth = room.addPlayer({ name: "Nueve", socketId: "socket-9" });
  assert.equal(ninth.waiting, true);
  assert.equal(ninth.position, 1);
  assert.equal(room.waiting.length, 1);
  assert.equal(room.snapshot().waiting[0].name, "Nueve");
});

test("first-arrival-wins: solo el primer grab obtiene el cubo", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart({ cardId: 1 });
  const cubeId = room.cubes[0].id;
  assert.equal(room.grab(players[0].id, cubeId), true);
  assert.equal(room.grab(players[1].id, cubeId), false);
  assert.equal(room.getCube(cubeId).heldBy, players[0].id);
});

test("posesión exclusiva: el que no posee no puede mover", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart({ cardId: 1 });
  const cubeId = room.cubes[0].id;
  room.grab(players[0].id, cubeId);
  assert.equal(room.move(players[0].id, cubeId, 0.3, 0.4), true);
  assert.equal(room.move(players[1].id, cubeId, 0.8, 0.8), false);
  assert.equal(room.getCube(cubeId).x, 0.3);
});

test("al soltar, otro jugador puede tomar el cubo", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart({ cardId: 1 });
  const cubeId = room.cubes[0].id;
  room.grab(players[0].id, cubeId);
  assert.equal(room.release(players[0].id, cubeId), true);
  assert.equal(room.grab(players[1].id, cubeId), true);
});

test("mover fuera de rango se recorta y valores inválidos se ignoran", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart({ cardId: 1 });
  const cubeId = room.cubes[0].id;
  const cube = room.getCube(cubeId);
  room.grab(players[0].id, cubeId);
  assert.equal(room.move(players[0].id, cubeId, 4, -2), true);
  assert.equal(cube.x, 1);
  assert.equal(cube.y, 0);
  const before = { x: cube.x, y: cube.y };
  assert.equal(room.move(players[0].id, cubeId, NaN, 0.5), false);
  assert.deepEqual({ x: cube.x, y: cube.y }, before);
});

test("la desconexión libera los cubos y rota al líder", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart({ cardId: 1 });
  const cubeId = room.cubes[0].id;
  room.grab(players[0].id, cubeId);
  room.removePlayer(players[0].id);
  assert.equal(room.getCube(cubeId).heldBy, null);
  assert.equal(room.leaderId, players[1].id);
});

test("turnStop congela el tablero y libera la posesión", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart({ cardId: 1 });
  const cubeId = room.cubes[0].id;
  room.grab(players[0].id, cubeId);
  assert.equal(room.turnStop("manual"), true);
  assert.equal(room.phase, "frozen");
  assert.equal(room.getCube(cubeId).heldBy, null);
  assert.equal(room.grab(players[1].id, cubeId), false);
});

test("turnStart reinicia los cubos a la bandeja", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart({ cardId: 1 });
  const initial = room.cubes.map(c => ({ x: c.x, y: c.y }));
  const cubeId = room.cubes[0].id;
  room.grab(players[0].id, cubeId);
  room.move(players[0].id, cubeId, 0.2, 0.2);
  room.turnStart({ cardId: 2 });
  assert.deepEqual(room.cubes.map(c => ({ x: c.x, y: c.y })), initial);
  assert.equal(room.phase, "building");
  assert.equal(room.turn.number, 2);
});

test("turnResolve guarda el resultado y suelta los cubos", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart({ cardId: 1 });
  const cubeId = room.cubes[0].id;
  room.grab(players[0].id, cubeId);
  room.turnStop("timeout");
  room.turnResolve("failed");
  assert.equal(room.phase, "resolved");
  assert.equal(room.turn.result, "failed");
  assert.equal(room.getCube(cubeId).heldBy, null);
});

test("rejoin restaura al jugador con su token", () => {
  const { room, players } = roomWithPlayers(2);
  const original = players[0];
  room.removePlayer(original.id);
  const result = room.rejoinPlayer({ token: original.token, socketId: "socket-rejoin" });
  assert.equal(result.player.id, original.id);
  assert.equal(result.player.connected, true);
});

test("el snapshot no expone tokens ni sockets", () => {
  const { room } = roomWithPlayers(2);
  const snapshot = room.snapshot();
  for (const player of snapshot.players) {
    assert.equal(player.token, undefined);
    assert.equal(player.socketId, undefined);
  }
});

test("rotateLeader pasa al siguiente jugador conectado", () => {
  const { room, players } = roomWithPlayers(2);
  assert.equal(room.leaderId, players[0].id);
  room.rotateLeader();
  assert.equal(room.leaderId, players[1].id);
});

test("expulsar invalida el token, libera la plaza y promueve al primero de la espera", () => {
  const { room, players } = roomWithPlayers(8);
  const waiter = room.addPlayer({ name: "Espera", socketId: "socket-wait" }).player;
  const victim = players[2];
  const outcome = room.kickPlayer(victim.id);
  assert.equal(outcome.kicked.id, victim.id);
  assert.equal(room.findByToken(victim.token), null);
  assert.equal(room.players.size, 8);
  assert.equal(room.waiting.length, 0);
  assert.equal(outcome.promoted[0].player.token, waiter.token);
  assert.equal(outcome.promoted[0].previousId, waiter.id);
});

test("el rejoin de un jugador en espera conserva su posici\u00f3n", () => {
  const { room } = roomWithPlayers(8);
  const first = room.addPlayer({ name: "Cola 1", socketId: "socket-a" }).player;
  room.addPlayer({ name: "Cola 2", socketId: "socket-b" });
  first.connected = false;
  first.socketId = null;
  const rejoined = room.rejoinPlayer({ token: first.token, socketId: "socket-c" });
  assert.equal(rejoined.error, undefined);
  assert.equal(rejoined.waiting, true);
  assert.equal(rejoined.player.id, first.id);
  assert.equal(rejoined.position, room.waiting.indexOf(first) + 1);
});

test("turnResolve promueve a la espera si hay una plaza libre", () => {
  const { room, players } = roomWithPlayers(8);
  room.hostPlayerId = players[0].id;
  const waiter = room.addPlayer({ name: "Cola", socketId: "socket-wait" });
  assert.equal(waiter.waiting, true);
  room.players.delete(players[1].id); // simula una plaza libre sin promoción previa
  room.turnStart({ cardId: 3 });
  const outcome = room.turnResolve("armed");
  assert.equal(outcome.promoted.length, 1);
  assert.equal(room.waiting.length, 0);
  assert.equal(room.players.size, 8);
  assert.equal(room.findByToken(waiter.player.token) !== null, true);
});

test("transferHost conserva la identidad del destino, cambia el token y hereda el liderato", () => {
  const { room, players } = roomWithPlayers(3);
  room.hostPlayerId = players[0].id;
  room.leaderId = players[0].id;
  const oldToken = room.hostToken;
  const target = players[1];
  const outcome = room.transferHost({ targetPlayerId: target.id });
  assert.equal(outcome.error, undefined);
  assert.equal(room.hostPlayerId, target.id);
  assert.equal(room.hostToken !== oldToken, true);
  assert.equal(room.leaderId, target.id);
  assert.equal(room.getPlayer(target.id).name, target.name);
  assert.equal(room.getPlayer(players[0].id), null);
  assert.equal(room.findByToken(players[0].token), null);
});

test("transferHost promueve a la espera al liberar la plaza del host saliente", () => {
  const { room, players } = roomWithPlayers(8);
  room.hostPlayerId = players[0].id;
  const waiter = room.addPlayer({ name: "Cola", socketId: "socket-wait" }).player;
  const outcome = room.transferHost({ targetPlayerId: players[2].id });
  assert.equal(outcome.promoted.length, 1);
  assert.equal(outcome.promoted[0].player.token, waiter.token);
  assert.equal(room.players.size, 8);
  assert.equal(room.waiting.length, 0);
});

test("el snapshot de la espera no expone tokens ni sockets", () => {
  const { room } = roomWithPlayers(8);
  room.addPlayer({ name: "Cola", socketId: "socket-wait" });
  const snapshot = room.snapshot();
  for (const waiter of snapshot.waiting) {
    assert.equal(waiter.token, undefined);
    assert.equal(waiter.socketId, undefined);
  }
});

test("turnStart elige carta, duración y cara en el servidor", () => {
  const { room } = roomWithPlayers(2);
  room.turnStart();
  const t = room.turn;
  assert.ok(t.cardId >= 1 && t.cardId <= 28);
  assert.ok(t.duration >= 15 && t.duration <= 25);
  assert.ok(t.faceIndex >= 0 && t.faceIndex <= 5);
  assert.equal(t.outcome, null);
});

test("el mazo no repite carta hasta agotar las 28", () => {
  const { room } = roomWithPlayers(2);
  const dealt = [];
  for (let i = 0; i < 28; i++) dealt.push(room.drawCard());
  assert.equal(new Set(dealt).size, 28);
  assert.equal(room.drawCard(), null);
});

test("agotar el mazo termina la partida y solo reset vuelve a barajar", () => {
  const { room } = roomWithPlayers(2);
  for (let i = 0; i < 28; i++) room.drawCard();
  assert.equal(room.turnStart(), null);
  assert.equal(room.phase, "gameover");
  assert.equal(room.snapshot().cardsLeft, 0);
  assert.equal(room.reset().cardsLeft, 28);
  assert.equal(room.phase, "lobby");
});

test("turnResolve calcula desenlace y mueve el reactor según el resultado", () => {
  const { room } = roomWithPlayers(2);
  room.turnStart();
  const cardId = room.turn.cardId;
  room.turnStop("manual");
  const armed = room.turnResolve("armed");
  if (cardId === 28) {
    assert.equal(armed.outcome.result, "all_drink");
    assert.equal(armed.outcome.delta, -1);
  } else {
    assert.equal(armed.outcome.result, "armed");
    assert.equal(armed.outcome.delta, 1);
    assert.equal(armed.outcome.reactorLevel, 5);
  }
  assert.equal(room.snapshot().reactor.level, armed.outcome.reactorLevel);
});

test("un timeout se resuelve como fallo sin importar el reporte", () => {
  const { room } = roomWithPlayers(2);
  room.turnStart();
  room.turn.cardId = 1; // evita la carta 28 (siempre TODOS BEBEN)
  room.turnStop("timeout");
  const out = room.turnResolve("armed");
  assert.equal(out.outcome.result, "failed");
  assert.equal(out.outcome.timeout, true);
  assert.equal(out.outcome.delta, -1);
});

test("un jugador solo puede sostener un cubo a la vez", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart();
  assert.equal(room.grab(players[0].id, room.cubes[0].id), true);
  assert.equal(room.grab(players[0].id, room.cubes[1].id), false);
  assert.equal(room.getCube(room.cubes[1].id).heldBy, null);
  assert.equal(room.grab(players[1].id, room.cubes[1].id), true);
});

test("mover sobre otro cubo se ignora sin cambiar la posición", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart();
  const cube = room.cubes[0];
  const other = room.cubes[1];
  room.grab(players[0].id, cube.id);
  const before = { x: cube.x, y: cube.y };
  assert.equal(room.move(players[0].id, cube.id, other.x, other.y), false);
  assert.deepEqual({ x: cube.x, y: cube.y }, before);
});

test("soltar sobre otro cubo devuelve el cubo a la bandeja sin avisar", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart();
  const cube = room.cubes[0];
  const other = room.cubes[1];
  const home = { x: cube.x, y: cube.y };
  room.grab(players[0].id, cube.id);
  assert.equal(room.move(players[0].id, cube.id, 0.35, 0.35), true);
  assert.equal(room.release(players[0].id, cube.id, other.x, other.y), true);
  assert.deepEqual({ x: cube.x, y: cube.y }, home);
  assert.equal(cube.heldBy, null);
});

test("al parar se sueltan los cubos pero el armado queda visible", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart();
  const cube = room.cubes[0];
  room.grab(players[0].id, cube.id);
  room.move(players[0].id, cube.id, 0.4, 0.3);
  assert.equal(room.turnStop("manual"), true);
  assert.equal(cube.heldBy, null);
  assert.equal(cube.x, 0.4);
  assert.equal(cube.y, 0.3);
  room.turnResolve("armed");
  const reset = room.getCube(cube.id);
  assert.deepEqual({ x: reset.x, y: reset.y }, { x: cube.home.x, y: cube.home.y });
});

test("desconectar al dueño devuelve su cubo a la bandeja", () => {
  const { room, players } = roomWithPlayers(2);
  room.turnStart();
  const cube = room.cubes[0];
  const home = { x: cube.x, y: cube.y };
  room.grab(players[0].id, cube.id);
  room.move(players[0].id, cube.id, 0.4, 0.3);
  room.removePlayer(players[0].id);
  assert.equal(cube.heldBy, null);
  assert.deepEqual({ x: cube.x, y: cube.y }, home);
});