(function (global) {
  "use strict";

  var SHOTNOBYL = (global.SHOTNOBYL = global.SHOTNOBYL || {});
  var KEY_HOST = "shotnobyl.phygital.host";

  var socket = null;
  var hooks = {};
  var refs = {};
  var state = { roomId: "", hostToken: "", playerId: "", room: null, qr: "", url: "", connected: false, firstConnect: true };
  var confirmResolve = null;

  function storeGet(key) { try { return global.localStorage.getItem(key); } catch (e) { return null; } }
  function storeSet(key, value) { try { global.localStorage.setItem(key, value); } catch (e) { /* noop */ } }
  function storeRemove(key) { try { global.localStorage.removeItem(key); } catch (e) { /* noop */ } }
  function loadHost() { try { return JSON.parse(storeGet(KEY_HOST) || "null"); } catch (e) { return null; } }
  function saveHost() { if (!state.roomId || !state.hostToken) return; storeSet(KEY_HOST, JSON.stringify({ roomId: state.roomId, hostToken: state.hostToken })); }
  function normalizeRoom(value) { return String(value == null ? "" : value).trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4); }

  function q(id) { return document.getElementById(id); }

  function askConfirm(message) {
    return new Promise(function (resolve) {
      if (!refs.confirmDialog || typeof refs.confirmDialog.showModal !== "function") {
        resolve(global.confirm(message));
        return;
      }
      if (refs.confirmDialog.open) refs.confirmDialog.close();
      if (refs.confirmMessage) refs.confirmMessage.textContent = message;
      confirmResolve = resolve;
      refs.confirmDialog.showModal();
    });
  }

  function closeConfirm(value) {
    if (refs.confirmDialog && refs.confirmDialog.open) refs.confirmDialog.close();
    if (confirmResolve) {
      var resolve = confirmResolve;
      confirmResolve = null;
      resolve(Boolean(value));
    }
  }

  function setStatus(message, kind) {
    if (refs.lobbyStatus) refs.lobbyStatus.textContent = message;
    if (refs.roomStatus) refs.roomStatus.textContent = message;
    var targets = [refs.lobbyStatus, refs.roomStatus];
    for (var i = 0; i < targets.length; i++) {
      if (!targets[i]) continue;
      targets[i].classList.toggle("is-error", kind === "error");
      targets[i].classList.toggle("is-ok", kind === "ok");
    }
  }

  function connect() {
    if (typeof global.io !== "function") return;
    if (socket) return;
    socket = global.io({ reconnection: true, reconnectionDelay: 700, reconnectionDelayMax: 4000 });
    socket.on("connect", onConnect);
    socket.on("disconnect", function () { state.connected = false; });
    socket.on("room:state", function (room) { state.room = room; renderLobby(); });
    socket.on("player:joined", function () { renderLobby(); global.setTimeout(reactorUpdate, 200); });
    socket.on("waiting:joined", function () { renderLobby(); });
    socket.on("player:left", function () { renderLobby(); });
    socket.on("waiting:left", function () { renderLobby(); });
    socket.on("host:changed", function (payload) { if (payload && payload.state) state.room = payload.state; renderLobby(); });
    socket.on("host:revoked", function () {
      storeRemove(KEY_HOST);
      state.roomId = ""; state.hostToken = ""; state.playerId = ""; state.room = null;
      renderLobby();
      setStatus("CEDISTE EL HOST. YA NO CONTROLAS ESTA SALA.", "error");
    });
    socket.on("host:leaderSpin", function () { if (hooks.onLeaderSpin) hooks.onLeaderSpin(); });
    socket.on("host:leaderStop", function () { if (hooks.onLeaderStop) hooks.onLeaderStop(); });
    socket.on("host:leaderResolve", function (p) { if (hooks.onLeaderResolve) hooks.onLeaderResolve(p && p.result); });
  }

  function onConnect() {
    state.connected = true;
    var saved = loadHost();
    var roomId = state.roomId, hostToken = state.hostToken;
    if (!roomId && saved) { roomId = saved.roomId; hostToken = saved.hostToken; }
    if (roomId && hostToken) {
      state.roomId = roomId; state.hostToken = hostToken;
      socket.emit("host:rejoin", { roomId: roomId, hostToken: hostToken }, function (res) {
        if (!res || !res.ok) { state.roomId = ""; state.hostToken = ""; state.room = null; storeRemove(KEY_HOST); state.firstConnect = false; renderLobby(); return; }
        state.roomId = res.roomId; state.hostToken = res.hostToken; state.playerId = res.playerId || state.playerId; state.qr = res.qr; state.url = res.url; state.room = res.state;
        saveHost(); state.firstConnect = false; reactorUpdate(); renderLobby();
      });
    } else { state.firstConnect = false; }
  }

  function renderLobby() {
    var room = state.room;
    if (refs.lobbyNoRoom) refs.lobbyNoRoom.hidden = Boolean(room);
    if (refs.lobbyRoom) refs.lobbyRoom.hidden = !room;
    if (!room) {
      if (refs.lobbyCode) refs.lobbyCode.textContent = "----";
      if (refs.lobbyCount) refs.lobbyCount.textContent = "0";
      if (refs.lobbyPlayers) refs.lobbyPlayers.textContent = "";
      if (refs.lobbyWaiting) refs.lobbyWaiting.textContent = "";
      if (refs.transferControls) refs.transferControls.hidden = true;
      setStatus(state.connected ? "SIN SALA. CREA UNA PARA EMPEZAR." : "CONECTANDO...", state.connected ? null : "error");
      return;
    }

    var inLobby = room.phase === "lobby";
    var players = room.players || [];
    var waiting = room.waiting || [];
    var connected = players.filter(function (p) { return p.connected; });

    if (refs.lobbyCode) refs.lobbyCode.textContent = room.id;
    if (refs.lobbyQr && state.qr) refs.lobbyQr.src = state.qr;
    if (refs.lobbyUrl) refs.lobbyUrl.textContent = state.url || "—";
    if (refs.lobbyCount) refs.lobbyCount.textContent = String(connected.length);
    if (refs.lobbyPhase) refs.lobbyPhase.textContent = inLobby ? "LOBBY" : "EN JUEGO · TURNO " + String(room.turn && room.turn.number || 0);

    if (refs.lobbyPlayers) {
      refs.lobbyPlayers.textContent = "";
      var frag = document.createDocumentFragment();
      players.forEach(function (player) {
        var row = document.createElement("li");
        row.className = "phy-lobby__player" + (player.connected ? "" : " is-offline");
        row.style.setProperty("--player-color", player.color || "#f2ebd8");
        var dot = document.createElement("i");
        var name = document.createElement("strong");
        name.textContent = player.name;
        row.appendChild(dot); row.appendChild(name);
        if (player.isLeader) { var tag = document.createElement("span"); tag.className = "phy-lobby__leader-tag"; tag.textContent = "LÍDER"; row.appendChild(tag); }
        if (player.id === room.hostPlayerId) { var hostTag = document.createElement("span"); hostTag.className = "phy-lobby__leader-tag"; hostTag.textContent = "HOST"; row.appendChild(hostTag); }
        if (inLobby && player.id !== state.playerId && player.id !== room.hostPlayerId) {
          var kick = document.createElement("button");
          kick.type = "button";
          kick.className = "phy-lobby__kick";
          kick.textContent = "×";
          kick.title = "Expulsar jugador";
          kick.addEventListener("click", function () {
            askConfirm("¿EXPULSAR A " + player.name + " DE LA SALA?").then(function (ok) {
              if (!ok || !socket || !state.roomId) return;
              socket.emit("host:kickPlayer", { playerId: player.id }, function (res) {
                if (!res || !res.ok) { setStatus("NO SE PUDO EXPULSAR", "error"); return; }
                renderLobby();
              });
            });
          });
          row.appendChild(kick);
        }
        frag.appendChild(row);
      });
      refs.lobbyPlayers.appendChild(frag);
    }

    if (refs.lobbyWaiting) {
      refs.lobbyWaiting.textContent = "";
      if (!waiting.length) {
        var empty = document.createElement("li");
        empty.className = "phy-lobby__waiting-empty";
        empty.textContent = "NADIE EN ESPERA";
        refs.lobbyWaiting.appendChild(empty);
      } else {
        waiting.forEach(function (waiter) {
          var row = document.createElement("li");
          row.className = "phy-lobby__player phy-lobby__player--wait";
          row.style.setProperty("--player-color", waiter.color || "#f2ebd8");
          var dot = document.createElement("i");
          var name = document.createElement("strong");
          name.textContent = String(waiter.position) + " · " + waiter.name;
          row.appendChild(dot); row.appendChild(name);
          if (inLobby && waiter.id !== state.playerId) {
            var kick = document.createElement("button");
            kick.type = "button";
            kick.className = "phy-lobby__kick";
            kick.textContent = "×";
            kick.title = "Expulsar de la espera";
            kick.addEventListener("click", function () {
              askConfirm("¿EXPULSAR A " + waiter.name + " DE LA ESPERA?").then(function (ok) {
                if (!ok || !socket) return;
                socket.emit("host:kickPlayer", { playerId: waiter.id }, function () { renderLobby(); });
              });
            });
            row.appendChild(kick);
          }
          refs.lobbyWaiting.appendChild(row);
        });
      }
    }

    if (refs.transferControls) {
      refs.transferControls.hidden = !inLobby || connected.length < 2;
      if (refs.transferSelect) {
        var current = refs.transferSelect.value;
        refs.transferSelect.textContent = "";
        connected.forEach(function (player) {
          if (player.id === state.playerId || player.id === room.hostPlayerId) return;
          var option = document.createElement("option");
          option.value = player.id;
          option.textContent = player.name;
          refs.transferSelect.appendChild(option);
        });
        if (current && refs.transferSelect.querySelector('option[value="' + current + '"]')) refs.transferSelect.value = current;
      }
    }

    setStatus("SALA LISTA · " + connected.length + " JUGADOR(ES) · " + waiting.length + " EN ESPERA", "ok");
  }

  function createRoom() {
    if (!socket) connect();
    if (!socket) return;
    if (refs.lobbyCreate) refs.lobbyCreate.disabled = true;
    socket.emit("host:create", {}, function (res) {
      if (refs.lobbyCreate) refs.lobbyCreate.disabled = false;
      if (!res || !res.ok) { setStatus("NO SE PUDO CREAR LA SALA", "error"); return; }
      state.roomId = res.roomId; state.hostToken = res.hostToken; state.playerId = res.playerId || state.playerId; state.qr = res.qr; state.url = res.url; state.room = res.state;
      saveHost(); state.firstConnect = false;
      reactorUpdate();
      renderLobby();
    });
  }

  function transferHost() {
    var targetId = refs.transferSelect ? refs.transferSelect.value : "";
    if (!targetId || !socket || !state.roomId) return;
    var target = ((state.room && state.room.players) || []).find(function (p) { return p.id === targetId; });
    askConfirm("¿CEDER LA PARTIDA A " + (target ? target.name : "ESE JUGADOR") + "? SALDRÁS DE LA SALA.").then(function (ok) {
      if (!ok) return;
      socket.emit("host:transfer", { targetPlayerId: targetId }, function (res) {
        if (!res || !res.ok) { setStatus("NO SE PUDO CEDER EL HOST", "error"); return; }
        storeRemove(KEY_HOST);
        state.roomId = ""; state.hostToken = ""; state.playerId = ""; state.room = null;
        renderLobby();
        setStatus("HOST CEDIDO. YA NO CONTROLAS LA SALA.", "ok");
      });
    });
  }

  function openLobby() {
    if (refs.lobbyDialog && !refs.lobbyDialog.open) refs.lobbyDialog.showModal();
    if (!state.connected) connect();
    renderLobby();
  }

  function turnStart(cardId, rotateLeader) {
    if (!socket || !state.roomId) return;
    socket.emit("host:turnStart", { cardId: cardId || null, rotateLeader: !!rotateLeader });
  }
  function turnStop() {
    if (!socket || !state.roomId) return;
    socket.emit("host:turnStop", {});
  }
  function turnResolve(result) {
    if (!socket || !state.roomId) return;
    socket.emit("host:turnResolve", { result: result || null });
  }

  function reactorUpdate() {
    if (!socket || !state.roomId) return;
    var reactor = global.SHOTNOBYL && global.SHOTNOBYL.Reactor;
    if (reactor && typeof reactor.getState === "function") {
      socket.emit("host:reactor", reactor.getState());
    }
  }

  function init(ctx) {
    hooks = ctx || {};
    refs = {
      lobbyDialog: q("phyLobbyDialog"),
      lobbyNoRoom: q("phyNoRoom"),
      lobbyRoom: q("phyRoom"),
      lobbyCreate: q("phyCreateBtn"),
      lobbyCode: q("phyCode"),
      lobbyQr: q("phyQr"),
      lobbyUrl: q("phyUrl"),
      copyBtn: q("phyCopyBtn"),
      lobbyPlayers: q("phyPlayers"),
      lobbyWaiting: q("phyWaiting"),
      lobbyCount: q("phyPlayerCount"),
      lobbyPhase: q("phyPhase"),
      lobbyStatus: q("phyLobbyStatus"),
      roomStatus: q("phyRoomStatus"),
      transferControls: q("phyTransferControls"),
      transferSelect: q("phyTransferSelect"),
      transferBtn: q("phyTransferBtn"),
      confirmDialog: q("phyConfirmDialog"),
      confirmMessage: q("phyConfirmMessage"),
      confirmYes: q("phyConfirmYes"),
      confirmNo: q("phyConfirmNo")
    };
    if (refs.lobbyCreate) refs.lobbyCreate.addEventListener("click", createRoom);
    if (refs.copyBtn) refs.copyBtn.addEventListener("click", function () {
      if (!state.url || !global.navigator || !global.navigator.clipboard) return;
      global.navigator.clipboard.writeText(state.url).catch(function () {});
      refs.copyBtn.textContent = "COPIADO";
      global.setTimeout(function () { refs.copyBtn.textContent = "COPIAR"; }, 1400);
    });
    if (refs.transferBtn) refs.transferBtn.addEventListener("click", transferHost);
    if (refs.confirmYes) refs.confirmYes.addEventListener("click", function () { closeConfirm(true); });
    if (refs.confirmNo) refs.confirmNo.addEventListener("click", function () { closeConfirm(false); });
    if (refs.confirmDialog) refs.confirmDialog.addEventListener("cancel", function (e) { e.preventDefault(); closeConfirm(false); });

    var params = new global.URLSearchParams(global.location.search || "");
    var urlRoom = normalizeRoom(params.get("room"));
    var urlToken = params.get("hostToken");
    if (urlRoom && urlToken) {
      state.roomId = urlRoom; state.hostToken = urlToken;
      saveHost();
    }
    connect();
    renderLobby();
  }

  SHOTNOBYL.Phygital = {
    init: init,
    createRoom: createRoom,
    openLobby: openLobby,
    reactorUpdate: reactorUpdate,
    turnStart: turnStart,
    turnStop: turnStop,
    turnResolve: turnResolve,
    transferHost: transferHost,
    isActive: function () { return Boolean(socket && socket.connected && state.roomId); },
    hasPlayers: function () { return state.room && state.room.players && state.room.players.some(function (p) { return p.connected; }); }
  };
})(window);
