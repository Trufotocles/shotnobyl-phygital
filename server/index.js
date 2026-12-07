"use strict";

const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { randomUUID, randomInt } = require("node:crypto");

const express = require("express");
const { Server } = require("socket.io");
const QRCode = require("qrcode");

const { Room } = require("./game/room");
const { MAX_PLAYERS, ROOM_CODE_LENGTH, ROOM_CODE_ALPHABET } = require("./game/constants");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_PORT = Number(process.env.PORT) || 8766;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;

function getLanIp() {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name] || []) {
      if (info.family === "IPv4" && !info.internal) candidates.push(info.address);
    }
  }
  return candidates.find(ip => ip.startsWith("192.168.")) || candidates.find(ip => ip.startsWith("10.")) || candidates[0] || "127.0.0.1";
}

function generateRoomCode(rooms) {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error("No se pudo generar código único");
}

function createServer(options = {}) {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new Server(httpServer, { cors: { origin: true }, maxHttpBufferSize: 1e6 });
  const rooms = new Map();
  const qrCache = new Map();
  const settings = { port: options.port ?? DEFAULT_PORT, publicUrl: options.publicUrl || process.env.PUBLIC_URL || "", tickMs: options.tickMs || 50 };

  app.disable("x-powered-by");
  app.use("/css", express.static(path.join(ROOT, "css")));
  app.use("/js", express.static(path.join(ROOT, "js")));
  app.use("/assets", express.static(path.join(ROOT, "assets")));
  // Una sola interfaz para host y jugadores; el rol se decide en el cliente.
  app.get("/", (_req, res) => res.sendFile(path.join(ROOT, "index.html")));
  app.get("/control", (_req, res) => res.sendFile(path.join(ROOT, "index.html")));
  app.get("/host-debug", (_req, res) => res.sendFile(path.join(ROOT, "host-debug.html")));
  // V2: misma app con ajustes de jugabilidad (grilla snap, sin castigo por
  // solape, devolución de cubo al desconectarse). V1 queda intacta en /.
  app.use("/v2", express.static(path.join(ROOT, "v2")));
  app.get("/v2", (_req, res) => res.sendFile(path.join(ROOT, "v2", "index.html")));
  app.get("/v2/", (_req, res) => res.sendFile(path.join(ROOT, "v2", "index.html")));
  app.get("/v2/control", (_req, res) => res.sendFile(path.join(ROOT, "v2", "index.html")));
  app.get("/api/health", (_req, res) => res.json({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()), lan: getLanIp() }));
  app.get("/api/rooms/:id", (req, res) => {
    const room = rooms.get(String(req.params.id || "").toUpperCase());
    if (!room) return res.status(404).json({ ok: false, error: "room_not_found" });
    return res.json({ ok: true, state: room.snapshot() });
  });

  function baseUrl() { return settings.publicUrl ? settings.publicUrl.replace(/\/$/, "") : `http://${getLanIp()}:${settings.port}`; }
  function roomPrefix(roomId) {
    const room = rooms.get(roomId);
    return room && room.version === 2 ? "/v2" : "";
  }
  function joinUrl(roomId) { return `${baseUrl()}${roomPrefix(roomId)}/control?room=${roomId}&join=1`; }
  async function makeQr(roomId) {
    const cached = qrCache.get(roomId);
    if (cached) return cached;
    const url = joinUrl(roomId);
    const dataUrl = await QRCode.toDataURL(url, { margin: 1, width: 256, errorCorrectionLevel: "M", color: { dark: "#0b0a0d", light: "#f2ebd8" } });
    const result = { url, dataUrl };
    qrCache.set(roomId, result);
    return result;
  }

  /* El QR se genera fuera del ack: la sala aparece al instante y el código
     llega después por socket. Se emite a TODA la sala para que cualquier
     jugador pueda mostrarlo y compartirlo desde su móvil. */
  function sendQrWhenReady(socket, roomId) {
    const deliver = (qr) => {
      const payload = { roomId, qr: qr.dataUrl, url: qr.url };
      io.to(roomId).emit("room:qr", payload);
      socket.emit("host:qr", payload); // compatibilidad con clientes anteriores
    };
    makeQr(roomId).then(deliver).catch((error) => {
      console.error("[room:qr]", error);
      deliver({ dataUrl: "", url: joinUrl(roomId) });
    });
  }

  function getRoom(socket) { return socket.data.roomId ? rooms.get(socket.data.roomId) : null; }
  function getHostRoom(socket) {
    if (socket.data.role !== "host") return null;
    const room = getRoom(socket);
    if (!room || room.hostToken !== socket.data.hostToken) return null;
    return room;
  }

  function broadcastState(room) { io.to(room.id).emit("room:state", room.snapshot()); }

  // Actualiza el rol de los sockets promovidos y avisa a sus dispositivos.
  function afterPromotions(room, promoted = []) {
    for (const item of promoted) {
      const target = item.socketId ? io.sockets.sockets.get(item.socketId) : null;
      if (!target || target.data.role !== "waiting") continue;
      target.data = { role: "player", roomId: room.id, playerId: item.player.id, hostToken: null };
      target.emit("player:promoted", {
        roomId: room.id,
        playerId: item.player.id,
        token: item.player.token,
        state: room.snapshot()
      });
    }
    if (promoted.length) broadcastState(room);
  }

  function hostLink(roomId, hostToken) {
    return `${roomPrefix(roomId)}/?room=${encodeURIComponent(roomId)}&hostToken=${encodeURIComponent(hostToken)}`;
  }

  function isLeaderSocket(socket, room) {
    return Boolean(room && socket.data.playerId && room.leaderId === socket.data.playerId);
  }

  // Un solo lugar para ejecutar y difundir cada fase del turno.
  function applyTurnStart(room, reply, _payload = {}) {
    const snap = room.turnStart({ leaderId: socketLeaderId(room) });
    if (!snap) {
      broadcastState(room);
      io.to(room.id).emit("game:over", { reason: "deck_empty", state: room.snapshot() });
      if (reply) reply({ ok: false, error: "deck_empty" });
      return null;
    }
    broadcastState(room);
    io.to(room.id).emit("turn:started", { turn: snap.turn, state: snap });
    if (reply) reply({ ok: true, state: snap });
    return snap;
  }

  function socketLeaderId(room) {
    const leader = room.players.get(room.leaderId);
    return leader ? leader.id : null;
  }

  function applyTurnStop(room, reply, reason = "manual") {
    if (!room.turnStop(reason)) {
      if (reply) reply({ ok: false, error: "not_building" });
      return false;
    }
    broadcastState(room);
    io.to(room.id).emit("turn:stopped", { turn: room.turn, reason: reason, state: room.snapshot() });
    if (reply) reply({ ok: true, state: room.snapshot() });
    return true;
  }

  function applyTurnResolve(room, reply, result = null) {
    const outcome = room.turnResolve(result);
    afterPromotions(room, outcome && outcome.promoted);
    broadcastState(room);
    io.to(room.id).emit("turn:resolved", {
      result: result,
      outcome: outcome.outcome,
      turn: room.turn,
      state: room.snapshot()
    });
    if (reply) reply({ ok: true, outcome: outcome.outcome, state: room.snapshot() });
    return outcome;
  }

  io.on("connection", (socket) => {
    socket.data = { role: null, roomId: null, playerId: null, hostToken: null };

    // Host crea sala
    socket.on("host:create", async (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const requestedName = String((payload && payload.name) || "").trim();
      try {
        const code = generateRoomCode(rooms);
        const hostToken = randomUUID();
        const version = Number(payload && payload.version) === 2 ? 2 : 1;
        const room = new Room(code, hostToken, { version });
        room.hostSocketId = socket.id;
        rooms.set(code, room);
        socket.join(code);
        socket.data = { role: "host", roomId: code, hostToken, playerId: null };

        // El host también es jugador (Jugador 1) y conserva el nombre escrito
        // en la pantalla inicial.
        const playerResult = room.addPlayer({ name: requestedName || "JUGADOR 1", socketId: socket.id });
        if (playerResult.player) {
          socket.data.playerId = playerResult.player.id;
          room.hostPlayerId = playerResult.player.id;
        }

        const cached = qrCache.get(code);
        reply({
          ok: true,
          roomId: code,
          hostToken,
          playerId: socket.data.playerId,
          qr: cached ? cached.dataUrl : "",
          url: cached ? cached.url : joinUrl(code),
          state: room.snapshot()
        });
        broadcastState(room);
        sendQrWhenReady(socket, code);
      } catch (error) {
        console.error("[host:create]", error);
        reply({ ok: false, error: "create_failed" });
      }
    });

    // Host recupera sala
    socket.on("host:rejoin", async (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const roomId = String(payload.roomId || "").trim().toUpperCase();
      const room = rooms.get(roomId);
      if (!room || room.hostToken !== payload.hostToken) return reply({ ok: false, error: "room_not_found" });
      // Si el host ya era jugador, su controlador deja de existir: la pantalla toma esa identidad.
      const hostPlayer = room.players.get(room.hostPlayerId);
      if (hostPlayer && hostPlayer.socketId && hostPlayer.socketId !== socket.id) {
        const previous = io.sockets.sockets.get(hostPlayer.socketId);
        if (previous && previous.data.role === "player") {
          previous.emit("player:replaced", { roomId: room.id });
          previous.leave(room.id);
          previous.data = { role: null, roomId: null, playerId: null, hostToken: null };
        }
      }
      room.hostSocketId = socket.id;
      socket.join(room.id);
      socket.data = { role: "host", roomId: room.id, hostToken: room.hostToken, playerId: socket.data.playerId || null };
      if (hostPlayer) {
        hostPlayer.socketId = socket.id;
        hostPlayer.connected = true;
        socket.data.playerId = hostPlayer.id;
      } else if (!socket.data.playerId && room.players.size) {
        const first = [...room.players.values()][0];
        first.socketId = socket.id; first.connected = true;
        socket.data.playerId = first.id;
        room.hostPlayerId = first.id;
      }
      if (!room.hostPlayerId && socket.data.playerId) room.hostPlayerId = socket.data.playerId;
      const cached = qrCache.get(room.id);
      reply({
        ok: true,
        roomId: room.id,
        hostToken: room.hostToken,
        playerId: socket.data.playerId,
        qr: cached ? cached.dataUrl : "",
        url: cached ? cached.url : joinUrl(room.id),
        state: room.snapshot()
      });
      broadcastState(room);
      sendQrWhenReady(socket, room.id);
    });

    // Jugador se une
    socket.on("host:reactor", (payload = {}) => {
      const room = getHostRoom(socket);
      if (!room) return;
      io.to(room.id).emit("reactor:state", payload || {});
    });

    // Compatibilidad: los eventos host:* siguen funcionando, pero solo si quien
    // emite es además el líder del turno. El reloj manda el líder, no el host.
    socket.on("host:turnStart", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getHostRoom(socket);
      if (!room) return reply({ ok: false, error: "not_host" });
      if (!isLeaderSocket(socket, room)) return reply({ ok: false, error: "not_leader" });
      applyTurnStart(room, reply, payload);
    });

    socket.on("host:turnStop", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getHostRoom(socket);
      if (!room) return reply({ ok: false, error: "not_host" });
      if (!isLeaderSocket(socket, room)) return reply({ ok: false, error: "not_leader" });
      applyTurnStop(room, reply, (payload && payload.reason) || "manual");
    });

    socket.on("host:turnResolve", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getHostRoom(socket);
      if (!room) return reply({ ok: false, error: "not_host" });
      if (!isLeaderSocket(socket, room)) return reply({ ok: false, error: "not_leader" });
      applyTurnResolve(room, reply, payload && payload.result ? payload.result : null);
    });

    // Reinicio de reactor: sigue siendo una acción de gestión del host.
    socket.on("host:reset", (_payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getHostRoom(socket);
      if (!room) return reply({ ok: false, error: "not_host" });
      const snap = room.reset();
      broadcastState(room);
      io.to(room.id).emit("room:reset", { state: snap });
      reply({ ok: true, state: snap });
    });

    // Host cede la partida a un jugador conectado y sale.
    socket.on("host:transfer", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getHostRoom(socket);
      if (!room) return reply({ ok: false, error: "not_host" });
      const targetPlayerId = String((payload && payload.targetPlayerId) || "");
      const target = room.getPlayer(targetPlayerId);
      if (!target || !target.connected) return reply({ ok: false, error: "player_not_found" });
      if (target.id === socket.data.playerId) return reply({ ok: false, error: "cannot_transfer_to_self" });

      const oldHostSocketId = room.hostSocketId;
      const oldPlayerId = room.hostPlayerId;
      const outcome = room.transferHost({ targetPlayerId });
      if (outcome.error) return reply({ ok: false, error: outcome.error });

      // El host saliente pierde la sesión y deja la sala.
      const oldHostSocket = oldHostSocketId ? io.sockets.sockets.get(oldHostSocketId) : null;
      if (oldHostSocket) {
        oldHostSocket.emit("host:revoked", { roomId: room.id, reason: "host_transferred" });
        oldHostSocket.leave(room.id);
        oldHostSocket.data = { role: null, roomId: null, playerId: null, hostToken: null };
      }

      // El nuevo host recibe el token en su controlador; desde ahí abre la pantalla.
      const targetSocket = target.socketId ? io.sockets.sockets.get(target.socketId) : null;
      if (targetSocket) {
        targetSocket.emit("host:granted", {
          roomId: room.id,
          hostToken: outcome.hostToken,
          link: hostLink(room.id, outcome.hostToken)
        });
      }

      afterPromotions(room, outcome.promoted);
      io.to(room.id).emit("host:changed", {
        roomId: room.id,
        hostPlayerId: room.hostPlayerId,
        leaderId: room.leaderId,
        formerHostId: oldPlayerId,
        state: room.snapshot()
      });
      broadcastState(room);
      reply({ ok: true, hostToken: outcome.hostToken, state: room.snapshot() });
    });

    // El líder ejecuta el reloj directamente en el servidor (sin relay al host).
    socket.on("leader:spin", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getRoom(socket);
      if (!room) return reply({ ok: false, error: "room_not_found" });
      if (!isLeaderSocket(socket, room)) return reply({ ok: false, error: "not_leader" });
      applyTurnStart(room, reply, payload);
    });

    socket.on("leader:stop", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getRoom(socket);
      if (!room) return reply({ ok: false, error: "room_not_found" });
      if (!isLeaderSocket(socket, room)) return reply({ ok: false, error: "not_leader" });
      const reason = (payload && payload.reason) || "manual";
      if (reason === "timeout") {
        const stopped = applyTurnStop(room, null, reason);
        if (!stopped) return reply({ ok: false, error: "not_building" });
        return applyTurnResolve(room, reply, "failed");
      }
      applyTurnStop(room, reply, reason);
    });

    socket.on("leader:resolve", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getRoom(socket);
      if (!room) return reply({ ok: false, error: "room_not_found" });
      if (!isLeaderSocket(socket, room)) return reply({ ok: false, error: "not_leader" });
      applyTurnResolve(room, reply, payload && payload.result ? payload.result : null);
    });

    /* Cubos: posesión, colisiones y posición las decide el servidor.
       El cliente solo envía intenciones; el arrastre se difunde en vivo. */
    socket.on("cube:grab", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getRoom(socket);
      if (!room) return reply({ ok: false, error: "room_not_found" });
      if (!socket.data.playerId) return reply({ ok: false, error: "not_player" });
      const cubeId = String((payload && payload.cubeId) || "");
      if (!room.grab(socket.data.playerId, cubeId)) return reply({ ok: false, error: "cube_unavailable" });
      const snap = room.snapshot();
      /* Sin eco al emisor: el cliente ya conoce su propia posición y la
         confirma con el ack. Evita que un cube:moved rezagado tire el cubo
         de vuelta mientras llega la confirmación del release. */
      socket.to(room.id).emit("cube:grabbed", {
        roomId: room.id, cubeId, playerId: socket.data.playerId, state: snap
      });
      reply({ ok: true, state: snap });
    });

    socket.on("cube:move", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : null;
      const room = getRoom(socket);
      if (!room || !socket.data.playerId) {
        if (reply) reply({ ok: false, error: "not_player" });
        return;
      }
      const cubeId = String((payload && payload.cubeId) || "");
      if (!room.move(socket.data.playerId, cubeId, payload && payload.x, payload && payload.y)) {
        if (reply) reply({ ok: false, error: "move_rejected" });
        return; // colisión: sin aviso, el cubo conserva su posición válida
      }
      const cube = room.getCube(cubeId);
      socket.to(room.id).emit("cube:moved", {
        roomId: room.id, cubeId, playerId: socket.data.playerId, x: cube.x, y: cube.y
      });
      if (reply) reply({ ok: true });
    });

    socket.on("cube:release", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getRoom(socket);
      if (!room) return reply({ ok: false, error: "room_not_found" });
      if (!socket.data.playerId) return reply({ ok: false, error: "not_player" });
      const cubeId = String((payload && payload.cubeId) || "");
      if (!room.release(socket.data.playerId, cubeId, payload && payload.x, payload && payload.y)) {
        return reply({ ok: false, error: "cube_not_held" });
      }
      const cube = room.getCube(cubeId);
      const snap = room.snapshot();
      socket.to(room.id).emit("cube:released", {
        roomId: room.id, cubeId, playerId: socket.data.playerId, x: cube.x, y: cube.y, state: snap
      });
      reply({ ok: true, state: snap });
    });

    socket.on("player:join", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const roomId = String(payload.roomId || "").trim().toUpperCase();
      const room = rooms.get(roomId);
      if (!room) return reply({ ok: false, error: "room_not_found" });
      const result = room.addPlayer({ name: payload.name, socketId: socket.id });
      socket.join(room.id);
      socket.data = {
        role: result.waiting ? "waiting" : "player",
        roomId: room.id,
        playerId: result.player.id,
        hostToken: null
      };
      const cachedQr = qrCache.get(room.id);
      reply({
        ok: true,
        waiting: result.waiting,
        position: result.position,
        playerId: result.player.id,
        token: result.player.token,
        qr: cachedQr ? cachedQr.dataUrl : "",
        url: cachedQr ? cachedQr.url : joinUrl(room.id),
        state: room.snapshot()
      });
      if (result.waiting) {
        io.to(room.id).emit("waiting:joined", { id: result.player.id, name: result.player.name, position: result.position });
      } else {
        io.to(room.id).emit("player:joined", { id: result.player.id, name: result.player.name, color: result.player.color });
      }
      broadcastState(room);
    });

    // Jugador reconecta (jugador activo o espera)
    socket.on("player:rejoin", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const roomId = String(payload.roomId || "").trim().toUpperCase();
      const room = rooms.get(roomId);
      if (!room) return reply({ ok: false, error: "room_not_found" });
      const result = room.rejoinPlayer({ token: payload.token, socketId: socket.id });
      if (result.error) return reply({ ok: false, error: result.error });
      socket.join(room.id);
      socket.data = {
        role: result.waiting ? "waiting" : "player",
        roomId: room.id,
        playerId: result.player.id,
        hostToken: null
      };
      const cachedQr = qrCache.get(room.id);
      reply({
        ok: true,
        waiting: result.waiting,
        position: result.position,
        playerId: result.player.id,
        token: result.player.token,
        qr: cachedQr ? cachedQr.dataUrl : "",
        url: cachedQr ? cachedQr.url : joinUrl(room.id),
        state: room.snapshot()
      });
      broadcastState(room);
    });

    // Jugador se va voluntariamente
    socket.on("player:leave", (_payload, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      if (socket.data.role !== "player" && socket.data.role !== "waiting") return reply({ ok: false, error: "not_player" });
      const room = rooms.get(socket.data.roomId);
      if (!room) return reply({ ok: false, error: "room_not_found" });
      const wasWaiting = socket.data.role === "waiting";
      const outcome = wasWaiting
        ? { kicked: room.getWaiter(socket.data.playerId), wasWaiting: true, promoted: [] }
        : room.kickPlayer(socket.data.playerId);
      if (!outcome || !outcome.kicked) return reply({ ok: false, error: "player_not_found" });
      if (wasWaiting) room.removeWaiter(socket.data.playerId);
      socket.leave(room.id);
      socket.data = { role: null, roomId: null, playerId: null, hostToken: null };
      io.to(room.id).emit(wasWaiting ? "waiting:left" : "player:left", { id: outcome.kicked.id, name: outcome.kicked.name });
      afterPromotions(room, outcome.promoted);
      broadcastState(room);
      reply({ ok: true });
    });

    // Host expulsa a un jugador (solo en lobby)
    socket.on("host:kickPlayer", (payload = {}, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = getHostRoom(socket);
      if (!room) return reply({ ok: false, error: "not_host" });
      if (room.phase !== "lobby") return reply({ ok: false, error: "not_lobby" });
      const playerId = String((payload && payload.playerId) || "");
      const target = room.getPlayer(playerId) || room.getWaiter(playerId);
      if (!target) return reply({ ok: false, error: "player_not_found" });
      if (playerId === room.hostPlayerId) return reply({ ok: false, error: "cannot_kick_host" });

      const socketId = target.socketId;
      const outcome = room.kickPlayer(playerId);
      if (!outcome) return reply({ ok: false, error: "kick_failed" });
      if (socketId) {
        const targetSocket = io.sockets.sockets.get(socketId);
        if (targetSocket) {
          targetSocket.emit("player:kicked", { roomId: room.id, name: target.name, reason: "kicked" });
          targetSocket.leave(room.id);
          targetSocket.data = { role: null, roomId: null, playerId: null, hostToken: null };
        }
      }
      io.to(room.id).emit(outcome.wasWaiting ? "waiting:left" : "player:left", { id: target.id, name: target.name });
      afterPromotions(room, outcome.promoted);
      broadcastState(room);
      reply({ ok: true });
    });

    // Desconexión
    socket.on("disconnect", () => {
      if (socket.data.role === "host") {
        const room = rooms.get(socket.data.roomId);
        if (room && room.hostSocketId === socket.id) {
          // v2: si el host (también jugador) pierde conexión, su cubo vuelve
          // a la bandeja para no quedar bloqueado. v1 intacto.
          if (room.version === 2 && room.hostPlayerId) {
            room.returnHeldToTray(room.hostPlayerId);
          }
          room.hostSocketId = null;
          room.touch();
          io.to(room.id).emit("host:disconnected", {});
          if (room.version === 2 && room.hostPlayerId) broadcastState(room);
        }
        return;
      }
      const room = rooms.get(socket.data.roomId);
      if (!room) return;
      if (socket.data.role === "waiting") {
        const waiter = room.getWaiter(socket.data.playerId);
        if (waiter && waiter.socketId === socket.id) {
          room.disconnectWaiter(waiter.id);
          io.to(room.id).emit("waiting:left", { id: waiter.id, name: waiter.name });
          broadcastState(room);
        }
        return;
      }
      if (socket.data.role === "player") {
        const player = room.getPlayer(socket.data.playerId);
        if (player && player.socketId === socket.id) {
          room.removePlayer(player.id);
          io.to(room.id).emit("player:left", { id: player.id, name: player.name });
          broadcastState(room);
        }
      }
    });
  });

  function start(port = settings.port) {
    return new Promise((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(port, "0.0.0.0", () => {
        httpServer.removeListener("error", reject);
        const address = httpServer.address();
        settings.port = address.port;
        resolve({ port: address.port, url: `http://localhost:${address.port}`, lanUrl: `http://${getLanIp()}:${address.port}`, lanIp: getLanIp() });
      });
    });
  }

  async function stop() {
    if (tickTimer) clearInterval(tickTimer);
    if (cleanupTimer) clearInterval(cleanupTimer);
    tickTimer = null; cleanupTimer = null;
    await new Promise((resolve) => io.close(resolve));
    if (httpServer.listening) await new Promise((resolve) => httpServer.close(resolve));
  }

  let tickTimer = setInterval(() => {}, 50);
  if (tickTimer.unref) tickTimer.unref();

  let cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [id, room] of rooms) {
      if (!room.hostSocketId && now - room.updatedAt > ROOM_TTL_MS) {
        rooms.delete(id);
        qrCache.delete(id);
      }
    }
  }, 60000);
  if (cleanupTimer.unref) cleanupTimer.unref();

  return { app, httpServer, io, rooms, settings, start, stop, getLanIp, baseUrl };
}

if (require.main === module) {
  const server = createServer();
  server.start().then((info) => {
    console.log("");
    console.log("  SHOTNOBYL · modo phygital");
    console.log("  -------------------------");
    console.log(`  Host app:    ${info.url}/`);
    console.log(`  Controlador: ${info.lanUrl}/control`);
    console.log(`  Debug host:  ${info.url}/host-debug`);
    console.log(`  Red local:   ${info.lanUrl}`);
    console.log("");
    console.log(`  Jugadores máx.: ${MAX_PLAYERS}`);
    console.log("");
  }).catch((error) => { console.error("No se pudo iniciar el servidor:", error); process.exitCode = 1; });
}

module.exports = { createServer, getLanIp, generateRoomCode };
