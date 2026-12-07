"use strict";

const { randomUUID, randomInt } = require("node:crypto");
const { performance } = require("node:perf_hooks");

const {
  MAX_PLAYERS,
  PLAYER_COLORS,
  PLAYER_NAME_MAX,
  CUBE_INVENTORY,
  CARD_TOTAL,
  TURN_DURATION_MIN,
  TURN_DURATION_MAX,
  FACE_COUNT,
  REACTOR_START,
  REACTOR_WIN,
  REACTOR_LOSE,
  CUBE_MIN_DISTANCE,
  initialCubePositions
} = require("./constants");

function cleanName(name) {
  const value = String(name == null ? "" : name).trim().replace(/\s+/g, " ").slice(0, PLAYER_NAME_MAX);
  return value || "JUGADOR";
}

function round(value) { return Math.round(value * 10000) / 10000; }

function createCubes() {
  const positions = initialCubePositions();
  return CUBE_INVENTORY.map((color, index) => ({
    id: `c${String(index + 1).padStart(2, "0")}`,
    color,
    x: positions[index].x,
    y: positions[index].y,
    /* Hueco de origen en la bandeja: al que vuelve si se solapa o se va su dueño. */
    home: { x: positions[index].x, y: positions[index].y },
    heldBy: null,
    heldAt: null,
    heldAtHr: null
  }));
}

class Room {
  constructor(id, hostToken, options = {}) {
    this.id = id;
    this.hostToken = hostToken;
    this.hostSocketId = null;
    this.hostPlayerId = null;
    // v2 habilita ajustes de jugabilidad (grilla snap, sin castigo por solape,
    // devolución de cubo al desconectarse). v1 queda intacto.
    this.version = options.version === 2 ? 2 : 1;
    this.phase = "lobby";
    this.leaderId = null;
    this.turn = {
      number: 0, cardId: null, duration: null, faceIndex: null,
      startedAt: null, stoppedAt: null, stopReason: null, elapsed: null,
      result: null, outcome: null
    };
    this.deck = this.shuffleDeck();
    this.reactor = { level: REACTOR_START };
    this.players = new Map();
    this.waiting = [];
    this.cubes = createCubes();
    this.createdAt = Date.now();
    this.updatedAt = this.createdAt;
    this._playerSeq = 0;
    this._waiterSeq = 0;
  }

  touch() { this.updatedAt = Date.now(); }

  colorFor(index) { return PLAYER_COLORS[index % PLAYER_COLORS.length]; }

  // Mazo de 28 cartas sin repetir. Al agotarse la partida termina; solo
  // host:reset vuelve a barajarlo.
  shuffleDeck() {
    const ids = [];
    for (let i = 1; i <= CARD_TOTAL; i++) ids.push(i);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    return ids;
  }

  drawCard() { return this.deck.length ? this.deck.pop() : null; }

  // Devuelve { waiting, player, position }. Si no hay plaza, entra a la cola.
  addPlayer({ name, socketId }) {
    const color = this.colorFor(this.players.size + this.waiting.length);
    if (this.players.size >= MAX_PLAYERS) {
      const waiter = {
        id: `w${++this._waiterSeq}`,
        token: randomUUID(),
        name: cleanName(name),
        color,
        connected: true,
        socketId: socketId || null,
        joinedAt: Date.now()
      };
      this.waiting.push(waiter);
      this.touch();
      return { waiting: true, player: waiter, position: this.waiting.length };
    }
    const id = `p${++this._playerSeq}`;
    const player = {
      id,
      token: randomUUID(),
      name: cleanName(name),
      socketId: socketId || null,
      color,
      connected: true,
      isLeader: false,
      joinedAt: Date.now()
    };
    this.players.set(id, player);
    if (!this.leaderId) this.leaderId = id;
    this.syncLeaderFlags();
    this.touch();
    return { waiting: false, player, position: 0 };
  }

  // Reingreso por token: funciona igual para jugadores activos y para la espera.
  rejoinPlayer({ token, socketId }) {
    const player = this.findByToken(token);
    if (player) {
      player.connected = true;
      player.socketId = socketId || null;
      if (!this.leaderId || !this.isConnected(this.leaderId)) this.leaderId = player.id;
      this.syncLeaderFlags();
      this.touch();
      return { waiting: false, player, position: 0 };
    }
    const waiter = this.findWaiterByToken(token);
    if (waiter) {
      waiter.connected = true;
      waiter.socketId = socketId || null;
      this.touch();
      return { waiting: true, player: waiter, position: this.waiting.indexOf(waiter) + 1 };
    }
    return { error: "player_not_found" };
  }

  // Desconectar conserva la plaza para permitir el rejoin con token.
  removePlayer(playerId) {
    const player = this.players.get(playerId);
    if (!player) return false;
    player.connected = false;
    player.socketId = null;
    this.returnHeldToTray(playerId);
    if (this.leaderId === playerId) this.rotateLeader();
    this.syncLeaderFlags();
    this.touch();
    return true;
  }

  removeWaiter(waiterId) {
    const index = this.waiting.findIndex(w => w.id === waiterId);
    if (index < 0) return false;
    this.waiting.splice(index, 1);
    this.touch();
    return true;
  }

  // Desconectar conserva el lugar en la cola para permitir el rejoin con token.
  disconnectWaiter(waiterId) {
    const waiter = this.getWaiter(waiterId);
    if (!waiter) return false;
    waiter.connected = false;
    waiter.socketId = null;
    this.touch();
    return true;
  }

  // Expulsar borra la identidad: el token queda invalidado.
  kickPlayer(playerId) {
    const waiter = this.getWaiter(playerId);
    if (waiter) {
      this.removeWaiter(playerId);
      return { kicked: waiter, wasWaiting: true, promoted: [] };
    }
    const player = this.players.get(playerId);
    if (!player) return false;
    this.returnHeldToTray(playerId);
    if (this.leaderId === playerId) this.rotateLeader();
    this.players.delete(playerId);
    if (this.hostPlayerId === playerId) this.hostPlayerId = null;
    const promoted = this.promoteWaiting();
    this.syncLeaderFlags();
    this.touch();
    return { kicked: player, wasWaiting: false, promoted };
  }

  // Pasa al siguiente jugador conectado; se usa al desconectar/expulsar al líder.
  rotateLeader() {
    const connected = [...this.players.values()].filter(p => p.connected);
    if (!connected.length) { this.leaderId = null; this.syncLeaderFlags(); return null; }
    const currentIndex = connected.findIndex(p => p.id === this.leaderId);
    const next = connected[(currentIndex + 1) % connected.length];
    this.leaderId = next.id;
    this.syncLeaderFlags();
    this.touch();
    return next.id;
  }

  syncLeaderFlags() { for (const p of this.players.values()) p.isLeader = p.id === this.leaderId; }
  isConnected(playerId) { const p = this.players.get(playerId); return Boolean(p && p.connected); }
  getPlayer(playerId) { return this.players.get(playerId) || null; }
  getWaiter(waiterId) { return this.waiting.find(w => w.id === waiterId) || null; }
  findByToken(token) { for (const p of this.players.values()) if (p.token === token) return p; return null; }
  findWaiterByToken(token) { return this.waiting.find(w => w.token === token) || null; }
  getPlayerBySocket(socketId) { for (const p of this.players.values()) if (p.socketId === socketId) return p; return null; }
  getWaiterBySocket(socketId) { return this.waiting.find(w => w.socketId === socketId) || null; }

  getCube(cubeId) { return this.cubes.find(c => c.id === cubeId) || null; }

  grab(playerId, cubeId) {
    if (this.phase !== "building") return false;
    const cube = this.getCube(cubeId);
    const player = this.players.get(playerId);
    if (!cube || !player || !player.connected) return false;
    if (cube.heldBy != null) return false;
    // Un jugador solo puede sostener un cubo a la vez.
    if (this.cubes.some(c => c.heldBy === playerId)) return false;
    cube.heldBy = playerId;
    cube.heldAt = Date.now();
    cube.heldAtHr = performance.now();
    this.touch();
    return true;
  }

  /* Dos cubos no pueden ocupar el mismo sitio. La distancia se mide en
     coordenadas normalizadas y equivale al tamaño visual de un cubo. */
  collides(cube, x, y) {
    return this.cubes.some(other => {
      if (other.id === cube.id) return false;
      return Math.hypot(other.x - x, other.y - y) < CUBE_MIN_DISTANCE;
    });
  }

  move(playerId, cubeId, x, y) {
    if (this.phase !== "building") return false;
    const cube = this.getCube(cubeId);
    if (!cube || cube.heldBy !== playerId) return false;
    const nx = Number(x), ny = Number(y);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return false;
    const px = Math.min(1, Math.max(0, nx));
    const py = Math.min(1, Math.max(0, ny));
    // Colisión silenciosa: el cubo conserva su última posición válida.
    if (this.collides(cube, px, py)) return false;
    cube.x = px;
    cube.y = py;
    this.touch();
    return true;
  }

  release(playerId, cubeId, x, y) {
    const cube = this.getCube(cubeId);
    if (!cube || cube.heldBy !== playerId) return false;
    const nx = Number(x), ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      const px = Math.min(1, Math.max(0, nx));
      const py = Math.min(1, Math.max(0, ny));
      if (this.collides(cube, px, py)) {
        // v1: se soltó encima de otro, vuelve a la bandeja sin avisar.
        // v2: sin castigo, conserva la última posición válida.
        if (this.version !== 2) {
          cube.x = cube.home.x;
          cube.y = cube.home.y;
        }
      } else {
        cube.x = px;
        cube.y = py;
      }
    } else if (this.collides(cube, cube.x, cube.y)) {
      if (this.version !== 2) {
        cube.x = cube.home.x;
        cube.y = cube.home.y;
      }
    }
    cube.heldBy = null; cube.heldAt = null; cube.heldAtHr = null;
    this.touch();
    return true;
  }

  releaseAllHeld(playerId = null) {
    for (const cube of this.cubes) {
      if (cube.heldBy != null && (playerId == null || cube.heldBy === playerId)) {
        cube.heldBy = null; cube.heldAt = null; cube.heldAtHr = null;
      }
    }
    this.touch();
  }

  /* Quien se va (desconexión, expulsión o cesión) devuelve su cubo a la bandeja. */
  returnHeldToTray(playerId) {
    for (const cube of this.cubes) {
      if (cube.heldBy === playerId) {
        cube.x = cube.home.x;
        cube.y = cube.home.y;
        cube.heldBy = null; cube.heldAt = null; cube.heldAtHr = null;
      }
    }
    this.touch();
  }

  resetCubes() {
    this.cubes = createCubes();
    this.touch();
  }

  // Llena las plazas libres con la cola, por orden de llegada.
  promoteWaiting() {
    const promoted = [];
    while (this.players.size < MAX_PLAYERS && this.waiting.length) {
      const waiter = this.waiting.shift();
      const id = `p${++this._playerSeq}`;
      const player = {
        id,
        token: waiter.token,
        name: waiter.name,
        color: waiter.color,
        socketId: waiter.socketId || null,
        connected: waiter.connected !== false,
        isLeader: false,
        joinedAt: waiter.joinedAt
      };
      this.players.set(id, player);
      if (!this.leaderId || !this.isConnected(this.leaderId)) this.leaderId = id;
      promoted.push({ player, previousId: waiter.id, socketId: waiter.socketId || null });
    }
    if (promoted.length) { this.syncLeaderFlags(); this.touch(); }
    return promoted;
  }

  // El host cede a un jugador conectado, conserva su identidad y se va.
  transferHost({ targetPlayerId } = {}) {
    const target = this.players.get(targetPlayerId);
    if (!target || !target.connected) return { error: "player_not_found", promoted: [] };
    const oldPlayer = this.players.get(this.hostPlayerId);
    const hostToken = randomUUID();
    let promoted = [];

    this.hostToken = hostToken;
    this.hostSocketId = null;
    this.hostPlayerId = target.id;
    if (oldPlayer) {
      this.returnHeldToTray(oldPlayer.id);
      this.players.delete(oldPlayer.id);
      if (this.leaderId === oldPlayer.id) this.leaderId = target.id;
      promoted = this.promoteWaiting();
    }
    this.syncLeaderFlags();
    this.touch();
    return { oldPlayer, target, hostToken, promoted };
  }

  // El servidor elige carta, duración y cara: todos los dispositivos ven lo mismo.
  turnStart({ leaderId = null } = {}) {
    if (leaderId && this.players.has(leaderId)) this.leaderId = leaderId;
    if (!this.leaderId || !this.isConnected(this.leaderId)) {
      const connected = [...this.players.values()].filter(p => p.connected);
      this.leaderId = connected.length ? connected[0].id : null;
    }
    if (!this.deck.length) {
      // 28 cartas jugadas: la partida termina. Solo el host puede reiniciar.
      this.phase = "gameover";
      this.touch();
      return null;
    }
    this.phase = "building";
    this.turn.number += 1;
    this.turn.cardId = this.drawCard();
    this.turn.duration = randomInt(TURN_DURATION_MIN, TURN_DURATION_MAX);
    this.turn.faceIndex = randomInt(0, FACE_COUNT - 1);
    this.turn.startedAt = Date.now();
    this.turn.stoppedAt = null;
    this.turn.stopReason = null;
    this.turn.elapsed = null;
    this.turn.result = null;
    this.turn.outcome = null;
    this.resetCubes();
    this.syncLeaderFlags();
    this.touch();
    return this.snapshot();
  }

  turnStop(reason = "manual") {
    if (this.phase !== "building") return false;
    this.phase = "frozen";
    this.turn.stoppedAt = Date.now();
    this.turn.stopReason = reason;
    this.turn.elapsed = round((this.turn.stoppedAt - this.turn.startedAt) / 1000);
    this.releaseAllHeld();
    this.touch();
    return true;
  }

  turnResolve(result = null) {
    this.phase = "resolved";
    this.turn.result = result || (this.turn.stopReason === "timeout" ? "failed" : null);
    // Al resolver, todos los cubos vuelven a la bandeja para el próximo turno.
    this.resetCubes();

    const timeout = this.turn.stopReason === "timeout";
    const allDrink = this.turn.cardId === CARD_TOTAL;
    const armed = !timeout && !allDrink && result === "armed";
    const finalResult = allDrink ? "all_drink" : armed ? "armed" : "failed";
    const delta = armed && !allDrink ? 1 : -1;
    this.reactor.level = Math.min(REACTOR_WIN, Math.max(REACTOR_LOSE, this.reactor.level + delta));

    this.turn.outcome = {
      result: finalResult,
      stamp: allDrink ? "CARTA 28" : armed ? "ÉXITO" : "FALLO",
      delta,
      faceIndex: this.turn.faceIndex,
      cardId: this.turn.cardId,
      duration: this.turn.duration,
      elapsed: this.turn.elapsed || this.turn.duration,
      timeout,
      allDrink,
      reactorLevel: this.reactor.level,
      win: this.reactor.level === REACTOR_WIN,
      lose: this.reactor.level === REACTOR_LOSE
    };

    this.rotateLeader();
    const promoted = this.promoteWaiting();
    this.syncLeaderFlags();
    this.touch();
    return { promoted, outcome: this.turn.outcome };
  }

  reset() {
    this.phase = "lobby";
    this.turn = {
      number: 0, cardId: null, duration: null, faceIndex: null,
      startedAt: null, stoppedAt: null, stopReason: null, elapsed: null,
      result: null, outcome: null
    };
    this.deck = this.shuffleDeck();
    this.reactor = { level: REACTOR_START };
    this.resetCubes();
    if (!this.leaderId || !this.isConnected(this.leaderId)) this.rotateLeader();
    this.syncLeaderFlags();
    this.touch();
    return this.snapshot();
  }

  publicCubes() { return this.cubes.map(c => ({ id: c.id, color: c.color, x: round(c.x), y: round(c.y), heldBy: c.heldBy })); }
  publicPlayers() { return [...this.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color, connected: p.connected, isLeader: p.id === this.leaderId })); }
  publicWaiting() { return this.waiting.map((w, index) => ({ id: w.id, name: w.name, color: w.color, connected: w.connected, position: index + 1 })); }
  snapshot() {
    return {
      id: this.id,
      version: this.version,
      phase: this.phase,
      leaderId: this.leaderId,
      hostPlayerId: this.hostPlayerId,
      turn: { ...this.turn },
      reactor: { ...this.reactor },
      players: this.publicPlayers(),
      waiting: this.publicWaiting(),
      cubes: this.publicCubes(),
      cardsLeft: this.deck.length,
      maxPlayers: MAX_PLAYERS,
      createdAt: this.createdAt
    };
  }
}

module.exports = { Room, cleanName };
