(function (global) {
  "use strict";

  /*
   * Una sola interfaz para host y jugadores.
   * Este modulo es el unico dueno del socket y del estado de la sala; el reloj
   * y el resultado los ejecuta el servidor cuando lo pide el lider.
   */
  var SHOTNOBYL = (global.SHOTNOBYL = global.SHOTNOBYL || {});
  var KEY_HOST = "shotnobyl.phygital.host";
  var KEY_PLAYER = "shotnobyl.phygital.player";
  var KEY_NAME = "shotnobyl.phygital.name";

  var socket = null;
  var hooks = {};
  var refs = {};
  var confirmResolve = null;
  var board = null;
  var state = {
    roomId: "", hostToken: "", playerId: "", token: "", name: "",
    room: null, connected: false, waiting: false, isHost: false,
    qr: "", url: "", qrError: false, qrPending: false, joining: false, noticeTimer: 0,
    gameOver: false, panelOpen: true, panelPhase: ""
  };

  function storeGet(key) { try { return global.localStorage.getItem(key); } catch (e) { return null; } }
  function storeSet(key, value) { try { global.localStorage.setItem(key, value); } catch (e) { /* noop */ } }
  function storeRemove(key) { try { global.localStorage.removeItem(key); } catch (e) { /* noop */ } }
  function load(key) { try { return JSON.parse(storeGet(key) || "null"); } catch (e) { return null; } }
  function save(key, value) { storeSet(key, JSON.stringify(value)); }

  function normalizeRoom(value) { return String(value == null ? "" : value).trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4); }
  function cleanName(value) { return String(value == null ? "" : value).trim().replace(/\s+/g, " ").slice(0, 16); }
  function pad2(value) { var n = Number(value) || 0; return n < 10 ? "0" + n : String(n); }
  function q(id) { return document.getElementById(id); }

  function errorText(code) {
    switch (code) {
      case "room_not_found": return "SALA NO ENCONTRADA. REVISA EL CODIGO.";
      case "room_full": return "LA SALA ESTA LLENA (8 JUGADORES).";
      case "not_lobby": return "SOLO SE PUEDE GESTIONAR LA SALA EN EL LOBBY.";
      case "not_leader": return "SOLO EL LIDER PUEDE MANEJAR EL RELOJ.";
      case "player_not_found": return "LA SESION EXPIRO. VUELVE A ENTRAR.";
      case "not_building": return "NO HAY UN TURNO EN CURSO.";
      case "not_host": return "SOLO EL HOST PUEDE HACER ESO.";
      case "not_player": return "ENTRA EN LA SALA PARA MOVER CUBOS.";
      case "cube_unavailable": return "ESE CUBO YA ESTA EN OTRA MANO.";
      case "cube_not_held": return "YA NO SOSTIENES ESE CUBO.";
      case "deck_empty": return "MAZO AGOTADO Â· LA PARTIDA TERMINO.";
      default: return "NO SE PUDO COMPLETAR LA ACCION.";
    }
  }

  function setNotice(message, kind) {
    if (!refs.notice) return;
    refs.notice.textContent = message || "";
    refs.notice.classList.toggle("is-error", kind === "error");
    refs.notice.classList.toggle("is-ok", kind === "ok");
    global.clearTimeout(state.noticeTimer);
    if (message && kind !== "error") {
      state.noticeTimer = global.setTimeout(function () { setNotice("", null); }, 3500);
    }
  }

  function setJoinError(message) {
    if (!refs.joinError) return;
    refs.joinError.textContent = message || "";
    refs.joinError.hidden = !message;
  }

  function setJoinStatus(message) {
    if (!refs.joinStatus) return;
    refs.joinStatus.textContent = message || "";
    refs.joinStatus.hidden = !message;
  }

  function setJoining(value) {
    state.joining = !!value;
    if (refs.joinBtn) refs.joinBtn.disabled = state.joining;
  }

  function updateConnection() {
    if (!refs.connection) return;
    refs.connection.textContent = state.connected ? "CONECTADO" : "SIN CONEXION";
    refs.connection.classList.toggle("is-offline", !state.connected);
  }

  function showScreen(which) {
    if (refs.joinScreen) refs.joinScreen.hidden = which !== "join";
    if (refs.playScreen) refs.playScreen.hidden = which === "join";
    if (refs.waitingScreen) refs.waitingScreen.hidden = which !== "waiting";
    if (which === "join") {
      if (refs.roomInput) refs.roomInput.value = state.roomId || refs.roomInput.value || "";
      updateConnection();
    }
  }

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
      var done = confirmResolve;
      confirmResolve = null;
      done(Boolean(value));
    }
  }

  /* El ack de create/rejoin no espera al QR: mientras tanto se muestra un
     placeholder y el cÃ³digo llega despuÃ©s por "host:qr". */
  function renderQr(fallbackRoomId) {
    var roomId = state.roomId || fallbackRoomId || "";
    if (refs.qr) {
      if (state.qr) {
        refs.qr.src = state.qr;
        refs.qr.hidden = false;
      } else {
        refs.qr.removeAttribute("src");
        refs.qr.hidden = true;
      }
    }
    if (refs.qrHint) {
      refs.qrHint.hidden = !!state.qr || !roomId;
      refs.qrHint.textContent = state.qrError ? "QR NO DISPONIBLE Â· USA EL ENLACE" : "GENERANDO QRâ€¦";
    }
    if (refs.roomUrl) {
      refs.roomUrl.textContent = state.url || (global.location ? global.location.origin + "/control?room=" + roomId : "/control?room=" + roomId);
    }
  }

  /* Llega a host y jugadores: el QR debe poder mostrarse desde cualquier mÃ³vil. */
  function onQr(payload) {
    if (!payload) return;
    if (payload.roomId && state.roomId && payload.roomId !== state.roomId) return;
    state.roomId = payload.roomId || state.roomId;
    state.qr = payload.qr || "";
    state.url = payload.url || state.url;
    state.qrError = !state.qr;
    state.qrPending = false;
    renderQr();
    if (state.qr) setNotice("QR LISTO Â· COMPARTE PARA UNIRTE", "ok");
  }

  function isLeader() { return Boolean(state.room && state.playerId && state.room.leaderId === state.playerId); }
  function phaseText(phase) {
    return phase === "building" ? "ARMANDO" : phase === "frozen" ? "DETENIDO" : phase === "resolved" ? "RESUELTO" : phase === "gameover" ? "FIN" : "LOBBY";
  }

  /* Giro, parada y resoluciÃ³n: el lÃ­der manda; los demÃ¡s solo miran. */
  function renderActions() {
    var phase = state.room && state.room.phase;
    var leader = isLeader();
    var decide = leader && phase === "frozen";
    if (refs.armedBtn) refs.armedBtn.hidden = !decide;
    if (refs.failedBtn) refs.failedBtn.hidden = !decide;
    if (refs.boardHint) {
      refs.boardHint.textContent = phase === "building"
        ? (leader ? "ARRASTRA UN CUBO Â· TU CUBO SE VE EN TODOS" : "ARRASTRA UN CUBO MIENTRAS GIRA EL RELOJ")
        : phase === "frozen" ? "PATRÃ“N CONGELADO Â· EL LÃDER RESUELVE"
        : "SOLO SE MUEVE MIENTRAS GIRA EL RELOJ";
    }
    if (refs.gameOver) {
      refs.gameOver.hidden = !(state.gameOver || phase === "gameover");
    }
  }

  /* El tablero solo envÃ­a intenciones; el servidor decide cada posiciÃ³n. */
  function onCubeGrab(cubeId) {
    if (!socket || !socket.connected) return;
    socket.emit("cube:grab", { cubeId: cubeId }, function (res) {
      if (!res || !res.ok) { board.rejectGrab(); return; }
      board.confirmGrab(cubeId);
      if (res.state) board.setState(res.state);
    });
  }

  function onCubeMove(cubeId, x, y) {
    if (socket && socket.connected) socket.emit("cube:move", { cubeId: cubeId, x: x, y: y });
  }

  function onCubeRelease(cubeId, x, y) {
    if (!socket || !socket.connected) return;
    socket.emit("cube:release", { cubeId: cubeId, x: x, y: y }, function (res) {
      if (res && res.ok && res.state) board.setState(res.state);
    });
  }

  function onGameOver(payload) {
    state.gameOver = true;
    if (payload && payload.state) applyRoom(payload.state);
    setNotice("MAZO AGOTADO Â· PARTIDA TERMINADA", "error");
  }

  function renderPlayers() {
    if (!refs.players || !state.room) return;
    var inLobby = state.room.phase === "lobby";
    var frag = document.createDocumentFragment();
    (state.room.players || []).forEach(function (player) {
      var row = document.createElement("li");
      row.className = "phy-player" + (player.connected ? "" : " is-offline") + (player.isLeader ? " is-leader" : "");
      row.style.setProperty("--player-color", player.color || "#f2ebd8");
      var dot = document.createElement("i");
      var name = document.createElement("strong");
      name.textContent = player.name + (player.id === state.playerId ? " (TU)" : "");
      row.appendChild(dot); row.appendChild(name);
      if (player.isLeader) {
        var leader = document.createElement("em");
        leader.className = "is-leader";
        leader.textContent = "â˜… LÃDER Â· GIRA";
        row.appendChild(leader);
      }
      if (player.id === state.room.hostPlayerId) {
        var host = document.createElement("em");
        host.textContent = "HOST";
        row.appendChild(host);
      }
      if (state.isHost && inLobby && player.id !== state.playerId && player.id !== state.room.hostPlayerId) {
        row.appendChild(kickButton(player.name, player.id, "Expulsar jugador"));
      }
      frag.appendChild(row);
    });
    refs.players.textContent = "";
    refs.players.appendChild(frag);

    if (!refs.waitingList) return;
    var waiters = state.room.waiting || [];
    var wf = document.createDocumentFragment();
    if (!waiters.length) {
      var empty = document.createElement("li");
      empty.className = "phy-player is-empty";
      empty.textContent = "NADIE EN ESPERA";
      wf.appendChild(empty);
    }
    waiters.forEach(function (waiter) {
      var row = document.createElement("li");
      row.className = "phy-player is-waiting";
      row.style.setProperty("--player-color", waiter.color || "#f2ebd8");
      var dot = document.createElement("i");
      var name = document.createElement("strong");
      name.textContent = pad2(waiter.position) + " Â· " + waiter.name;
      row.appendChild(dot); row.appendChild(name);
      if (state.isHost && inLobby) row.appendChild(kickButton(waiter.name, waiter.id, "Expulsar de la espera"));
      wf.appendChild(row);
    });
    refs.waitingList.textContent = "";
    refs.waitingList.appendChild(wf);
  }

  function kickButton(name, playerId, title) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "phy-kick";
    btn.textContent = "Ã—";
    btn.title = title;
    btn.addEventListener("click", function () {
      askConfirm("Â¿EXPULSAR A " + name + " DE LA SALA?").then(function (ok) {
        if (!ok || !socket) return;
        socket.emit("host:kickPlayer", { playerId: playerId }, function (res) {
          if (!res || !res.ok) setNotice(errorText(res && res.error), "error");
        });
      });
    });
    return btn;
  }

  function renderWaiting() {
    if (!state.waiting || !state.room) return;
    var me = null;
    (state.room.waiting || []).forEach(function (w) { if (w.id === state.playerId) me = w; });
    if (refs.waitingPosition) refs.waitingPosition.textContent = String(me ? me.position : state.position || 1);
    if (refs.waitingCount) refs.waitingCount.textContent = String((state.room.waiting || []).length || 1);
    if (refs.waitingTurn) refs.waitingTurn.textContent = pad2((state.room.turn && state.room.turn.number) || 0);
    if (refs.waitingNote) refs.waitingNote.textContent = state.room.phase === "lobby" ? "ESPERANDO UNA PLAZA" : "ESPERANDO A QUE TERMINE EL TURNO";
  }

  /* Panel de sala (jugadores, espera, QR, control): oculto durante el juego,
     visible al inicio o cuando alguien va a entrar. */
  function setSessionPanel(open) {
    state.panelOpen = Boolean(open);
    if (refs.panelBody) refs.panelBody.hidden = !state.panelOpen;
    if (refs.panelToggle) {
      refs.panelToggle.setAttribute("aria-expanded", state.panelOpen ? "true" : "false");
      refs.panelToggle.textContent = state.panelOpen ? "OCULTAR" : "SALA";
    }
  }

  function applyRoom(room) {
    if (!room) return;
    state.room = room;
    if (room.phase !== "gameover") state.gameOver = false;
    /* El panel de sala solo interesa en el lobby o al entrar gente: al
       arrancar el juego se oculta solo (el toggle manual se respeta hasta
       el cambio de fase). */
    var phase = room.phase || "lobby";
    if (phase !== state.panelPhase) {
      state.panelPhase = phase;
      setSessionPanel(phase === "lobby");
    }
    if (board) {
      board.setLocalPlayer(state.playerId);
      board.setState(room);
      board.setPhase(room.phase);
    }
    renderActions();
    var leader = isLeader();
    var me = null;
    (room.players || []).forEach(function (p) { if (p.id === state.playerId) me = p; });
    if (me && me.name) state.name = me.name;
    var leaderName = (room.players || []).filter(function (p) { return p.isLeader; })
      .map(function (p) { return p.name; })[0] || "â€”";

    if (refs.roomCode) refs.roomCode.textContent = room.id || state.roomId || "----";
    if (refs.phaseLabel) refs.phaseLabel.textContent = phaseText(room.phase);
    if (refs.roleLabel) {
      refs.roleLabel.textContent = state.name + (state.isHost ? " Â· HOST" : "") + (leader ? " Â· â˜… LÃDER" : "");
    }
    if (refs.leaderNotice) {
      refs.leaderNotice.textContent = leader
        ? "â˜… LÃDER Â· GIRAS TÃš EL RELOJ Â· PARAR Y RESOLVER TAMBIÃ‰N"
        : "â˜… LÃDER: " + leaderName + " Â· GIRA EL RELOJ";
      refs.leaderNotice.classList.toggle("is-leader", leader);
    }
    if (refs.leaderFlag) {
      refs.leaderFlag.hidden = !leader;
      refs.leaderFlag.textContent = leader ? "â˜… LÃDER Â· GIRA EL RELOJ" : "";
    }

    if (refs.hostPanel) refs.hostPanel.hidden = !state.isHost;
    renderQr(room.id);
    if (refs.transferControls) {
      var connected = (room.players || []).filter(function (p) { return p.connected && p.id !== state.playerId && p.id !== room.hostPlayerId; });
      refs.transferControls.hidden = !(state.isHost && room.phase === "lobby" && connected.length);
      if (refs.transferSelect) {
        var previous = refs.transferSelect.value;
        refs.transferSelect.textContent = "";
        connected.forEach(function (player) {
          var option = document.createElement("option");
          option.value = player.id;
          option.textContent = player.name;
          refs.transferSelect.appendChild(option);
        });
        if (previous && refs.transferSelect.querySelector('option[value="' + previous + '"]')) refs.transferSelect.value = previous;
      }
    }

    renderPlayers();
    renderWaiting();
    if (state.waiting) showScreen("waiting");
    else if (state.roomId && refs.playScreen && refs.playScreen.hidden) showScreen("play");

    var app = SHOTNOBYL.App;
    if (app) {
      if (typeof app.setLeader === "function") app.setLeader(leader);
      if (typeof app.setHost === "function") app.setHost(state.isHost);
      if (typeof app.syncRoom === "function") {
        app.syncRoom({
          phase: room.phase,
          turn: room.turn,
          reactor: room.reactor,
          isLeader: leader,
          isHost: state.isHost
        });
      }
    }
  }

  function connect() {
    if (typeof global.io !== "function") {
      setJoinError("NO SE PUDO CARGAR SOCKET.IO.");
      return;
    }
    if (socket) return;
    socket = global.io({ reconnection: true, reconnectionDelay: 700, reconnectionDelayMax: 4000, timeout: 8000 });

    socket.on("connect", function () { updateConnection(); renderActions(); onConnect(); });
    socket.on("disconnect", function () { state.connected = false; updateConnection(); renderActions(); });
    socket.on("connect_error", function () { state.connected = false; updateConnection(); renderActions(); });

    socket.on("room:state", applyRoom);
    socket.on("player:joined", function (p) {
      if (p && p.name) setNotice(p.name + " SE UNIO", "ok");
      /* Alguien acaba de entrar: se muestra el panel (QR/listas) otra vez. */
      setSessionPanel(true);
    });
    socket.on("player:left", function (p) { if (p && p.name) setNotice(p.name + " SALIO", "ok"); });
    socket.on("waiting:joined", function (p) {
      if (p && p.name) setNotice(p.name + " ENTRO EN ESPERA", "ok");
      setSessionPanel(true);
    });
    socket.on("waiting:left", function () { /* room:state actualiza la lista */ });
    socket.on("player:promoted", onPromoted);
    socket.on("player:kicked", function () {
      clearSession(); showScreen("join"); setJoinError("FUISTE EXPULSADO POR EL HOST.");
    });
    socket.on("player:replaced", function () {
      clearSession(); showScreen("join"); setJoinError("OTRA PANTALLA TOMO TU SESION.");
    });
    socket.on("room:qr", onQr);
    socket.on("host:qr", onQr);
    socket.on("host:changed", function (payload) { if (payload && payload.state) applyRoom(payload.state); });
    socket.on("host:disconnected", function () { setNotice("HOST DESCONECTADO", "error"); });
    socket.on("host:granted", onHostGranted);
    socket.on("host:revoked", function () {
      clearHostSession();
      showScreen("join");
      setJoinError("CEDISTE EL HOST. YA NO CONTROLAS ESTA SALA.");
    });

    socket.on("turn:started", function (payload) {
      /* Primero el estado (quiÃ©n es lÃ­der): si no, syncTurnControls aborta
         el giro del jugador que no es lÃ­der apenas empieza. */
      if (payload && payload.state) applyRoom(payload.state);
      if (SHOTNOBYL.App && SHOTNOBYL.App.onTurnStarted &&
          !(SHOTNOBYL.Perinola && SHOTNOBYL.Perinola.isRunning())) {
        SHOTNOBYL.App.onTurnStarted(payload && payload.turn);
      }
    });
    socket.on("turn:stopped", function (payload) {
      if (SHOTNOBYL.App && SHOTNOBYL.App.onTurnStopped) SHOTNOBYL.App.onTurnStopped(payload);
      if (payload && payload.state) applyRoom(payload.state);
    });
    socket.on("turn:resolved", function (payload) {
      if (SHOTNOBYL.App && SHOTNOBYL.App.onTurnResolved) SHOTNOBYL.App.onTurnResolved(payload);
      if (payload && payload.state) applyRoom(payload.state);
    });
    socket.on("room:reset", function (payload) {
      state.gameOver = false;
      if (SHOTNOBYL.App && SHOTNOBYL.App.resetLocal) SHOTNOBYL.App.resetLocal();
      if (payload && payload.state) applyRoom(payload.state);
      setNotice("SISTEMA REINICIADO", "ok");
    });

    /* Cubos: las posiciones vÃ¡lidas llegan del servidor; las colisiones y
       los movimientos rechazados no generan ninguna notificaciÃ³n. */
    socket.on("cube:grabbed", function (payload) {
      if (board && payload && payload.state) board.setState(payload.state);
    });
    socket.on("cube:moved", function (payload) {
      if (board && payload) board.remoteMove(payload.cubeId, payload.x, payload.y);
    });
    socket.on("cube:released", function (payload) {
      if (board && payload && payload.state) board.setState(payload.state);
    });
    socket.on("game:over", onGameOver);
  }

  function onConnect() {
    state.connected = true;
    updateConnection();
    var savedHost = load(KEY_HOST);
    var savedPlayer = load(KEY_PLAYER);

    if (state.hostToken && state.roomId) return rejoinHost();
    if (savedHost && savedHost.roomId && savedHost.hostToken) {
      state.roomId = savedHost.roomId;
      state.hostToken = savedHost.hostToken;
      return rejoinHost();
    }
    if (state.token && state.roomId) return rejoinPlayer();
    if (savedPlayer && savedPlayer.roomId && savedPlayer.token) {
      state.roomId = savedPlayer.roomId;
      state.token = savedPlayer.token;
      state.playerId = savedPlayer.playerId || "";
      state.name = savedPlayer.name || state.name;
      return rejoinPlayer();
    }
    showScreen("join");
  }

  function adoptHost(res) {
    state.roomId = res.roomId;
    state.hostToken = res.hostToken;
    state.playerId = res.playerId || state.playerId;
    state.isHost = true;
    state.qr = res.qr || state.qr;
    state.url = res.url || state.url;
    state.qrError = !state.qr;
    state.qrPending = !state.qr;
    renderQr();
    save(KEY_HOST, { roomId: state.roomId, hostToken: state.hostToken });
    if (res.state) applyRoom(res.state);
    showScreen(state.waiting ? "waiting" : "play");
    if (SHOTNOBYL.App && SHOTNOBYL.App.setRemote) SHOTNOBYL.App.setRemote(true);
  }

  function adoptPlayer(res) {
    state.roomId = state.roomId || res.state && res.state.id || "";
    state.playerId = res.playerId;
    state.token = res.token;
    state.waiting = !!res.waiting;
    state.position = res.position || state.position;
    state.isHost = false;
    state.qr = res.qr || state.qr;
    state.url = res.url || state.url;
    state.qrError = !state.qr;
    state.qrPending = !state.qr;
    renderQr();
    save(KEY_PLAYER, { roomId: state.roomId, playerId: state.playerId, token: state.token, name: state.name });
    if (res.state) applyRoom(res.state);
    showScreen(state.waiting ? "waiting" : "play");
    if (SHOTNOBYL.App && SHOTNOBYL.App.setRemote) SHOTNOBYL.App.setRemote(true);
  }

  function rejoinHost() {
    socket.emit("host:rejoin", { roomId: state.roomId, hostToken: state.hostToken, version: (window.SHOTNOBYL_APP_VERSION || 1) }, function (res) {
      if (!res || !res.ok) {
        clearHostSession();
        setJoinError("LA SESION DE HOST EXPIRO. CREA O UNETE A UNA SALA.");
        showScreen("join");
        return;
      }
      adoptHost(res);
      setJoinError("");
      setNotice("SALA RECUPERADA", "ok");
    });
  }

  function rejoinPlayer() {
    socket.emit("player:rejoin", { roomId: state.roomId, token: state.token, version: (window.SHOTNOBYL_APP_VERSION || 1) }, function (res) {
      if (!res || !res.ok) {
        clearPlayerSession();
        setJoinError("LA SESION EXPIRO. VUELVE A UNIRTE.");
        showScreen("join");
        return;
      }
      adoptPlayer(res);
      setJoinError("");
      setNotice("SALA RECUPERADA", "ok");
    });
  }

  function onPromoted(payload) {
    if (!payload) return;
    state.waiting = false;
    state.playerId = payload.playerId;
    state.token = payload.token;
    save(KEY_PLAYER, { roomId: state.roomId, playerId: state.playerId, token: state.token, name: state.name });
    if (payload.state) applyRoom(payload.state);
    showScreen("play");
    setNotice("ENTRASTE A LA PARTIDA", "ok");
  }

  function onHostGranted(payload) {
    if (!payload) return;
    var link = payload.link || ("/?room=" + payload.roomId + "&hostToken=" + payload.hostToken);
    if (global.location && global.location.origin && link.charAt(0) === "/") link = global.location.origin + link;
    state.granted = payload;
    state.grantedLink = link;
    if (refs.grantedLink) refs.grantedLink.textContent = link;
    if (refs.grantedDialog && !refs.grantedDialog.open) refs.grantedDialog.showModal();
  }

  function clearHostSession() {
    storeRemove(KEY_HOST);
    state.hostToken = "";
    state.isHost = false;
  }
  function clearPlayerSession() {
    storeRemove(KEY_PLAYER);
    state.token = "";
    state.playerId = "";
    state.waiting = false;
  }
  function clearSession() {
    clearHostSession(); clearPlayerSession();
    state.room = null; state.roomId = ""; state.qr = ""; state.url = "";
    state.qrError = false; state.qrPending = false; state.gameOver = false;
    state.panelPhase = "";
    setSessionPanel(true);
    renderActions();
  }

  function createRoom() {
    if (!socket) connect();
    if (!socket) return;
    if (refs.createBtn) refs.createBtn.disabled = true;
    var name = cleanName(refs.nameInput && refs.nameInput.value) || cleanName(state.name) || "JUGADOR 1";
    state.name = name;
    state.qr = "";
    state.url = "";
    state.qrError = false;
    state.qrPending = true;
    renderQr();
    storeSet(KEY_NAME, name);
    socket.emit("host:create", { name: name, version: (window.SHOTNOBYL_APP_VERSION || 2) }, function (res) {
      if (refs.createBtn) refs.createBtn.disabled = false;
      if (!res || !res.ok) { setJoinError("NO SE PUDO CREAR LA SALA."); return; }
      clearPlayerSession();
      adoptHost(res);
      setJoinError("");
      setNotice("SALA CREADA Â· COMPARTE EL QR", "ok");
    });
  }

  function joinRoom(roomId, name) {
    if (!socket) return;
    setJoining(true);
    setJoinStatus("ENTRANDO EN LA SALA " + roomId + "...");
    socket.emit("player:join", { roomId: roomId, name: name, version: (window.SHOTNOBYL_APP_VERSION || 1) }, function (res) {
      setJoining(false);
      setJoinStatus("");
      if (!res || !res.ok) { setJoinError(errorText(res && res.error)); return; }
      clearHostSession();
      state.name = name;
      storeSet(KEY_NAME, name);
      adoptPlayer(res);
      setJoinError("");
    });
  }

  function leaveRoom() {
    if (!socket || !state.roomId) return;
    socket.emit("player:leave", {}, function (res) {
      if (!res || !res.ok) return;
      var roomId = state.roomId;
      clearSession();
      showScreen("join");
      if (refs.roomInput) refs.roomInput.value = roomId;
      setNotice("SALISTE DE LA SALA", "ok");
    });
  }

  function transferHost() {
    if (!socket || !state.isHost) return;
    var targetId = refs.transferSelect ? refs.transferSelect.value : "";
    if (!targetId) return;
    var target = ((state.room && state.room.players) || []).find(function (p) { return p.id === targetId; });
    askConfirm("Â¿CEDER LA PARTIDA A " + (target ? target.name : "ESE JUGADOR") + "? SALDRAS DE LA SALA.").then(function (ok) {
      if (!ok) return;
      socket.emit("host:transfer", { targetPlayerId: targetId }, function (res) {
        if (!res || !res.ok) { setNotice(errorText(res && res.error), "error"); return; }
        clearHostSession();
        clearPlayerSession();
        state.room = null;
        state.roomId = "";
        showScreen("join");
        setJoinError("");
        setNotice("HOST CEDIDO", "ok");
      });
    });
  }

  function copyLink() {
    var url = state.url || (refs.roomUrl && refs.roomUrl.textContent) || "";
    if (!url || !global.navigator || !global.navigator.clipboard) return;
    global.navigator.clipboard.writeText(url).catch(function () {});
    if (refs.copyBtn) {
      refs.copyBtn.textContent = "COPIADO";
      global.setTimeout(function () { refs.copyBtn.textContent = "COPIAR"; }, 1400);
    }
  }

  function canLead() {
    if (!socket || !socket.connected) return false;
    if (!isLeader()) {
      setNotice(errorText("not_leader"), "error");
      return false;
    }
    return true;
  }
  function requestSpin() {
    if (!canLead()) return;
    socket.emit("leader:spin", function (res) {
      if (!res || !res.ok) setNotice(errorText(res && res.error), "error");
    });
  }
  function requestStop(reason) {
    if (!canLead()) return;
    socket.emit("leader:stop", { reason: reason || "manual" }, function (res) {
      if (!res || !res.ok) setNotice(errorText(res && res.error), "error");
    });
  }
  function requestResolve(result) {
    if (!canLead()) return;
    socket.emit("leader:resolve", { result: result }, function (res) {
      if (!res || !res.ok) setNotice(errorText(res && res.error), "error");
    });
  }

  function captureBoardImage() {
    try {
      if (board && board.canvas && typeof board.canvas.toDataURL === "function") {
        return board.canvas.toDataURL("image/png");
      }
    } catch (e) { /* noop */ }
    return "";
  }
  function requestReset() {
    if (!socket || !socket.connected || !state.isHost) return;
    socket.emit("host:reset", {}, function (res) {
      if (!res || !res.ok) setNotice(errorText(res && res.error), "error");
    });
  }
  function reactorUpdate() {
    if (!socket || !state.isHost || !SHOTNOBYL.Reactor || !SHOTNOBYL.Reactor.getState) return;
    socket.emit("host:reactor", SHOTNOBYL.Reactor.getState());
  }

  function openRoomDialog() {
    if (refs.roomDialog && !refs.roomDialog.open) refs.roomDialog.showModal();
    if (!socket) connect();
  }

  function bind() {
    if (refs.joinForm) {
      refs.joinForm.addEventListener("submit", function (event) {
        event.preventDefault();
        if (state.joining) return;
        var roomId = normalizeRoom(refs.roomInput && refs.roomInput.value);
        var name = cleanName(refs.nameInput && refs.nameInput.value) || "JUGADOR";
        if (roomId.length !== 4) {
          setJoinError("EL CODIGO DE SALA TIENE 4 CARACTERES.");
          if (refs.roomInput) refs.roomInput.focus();
          return;
        }
        state.name = name;
        joinRoom(roomId, name);
      });
    }
    if (refs.roomInput) {
      refs.roomInput.addEventListener("input", function () {
        var cursor = refs.roomInput.selectionStart;
        refs.roomInput.value = normalizeRoom(refs.roomInput.value);
        if (cursor != null) refs.roomInput.setSelectionRange(cursor, cursor);
      });
    }
    if (refs.createBtn) refs.createBtn.addEventListener("click", createRoom);
    if (refs.panelToggle) refs.panelToggle.addEventListener("click", function () { setSessionPanel(!state.panelOpen); });
    if (refs.armedBtn) refs.armedBtn.addEventListener("click", function () { requestResolve("armed"); });
    if (refs.failedBtn) refs.failedBtn.addEventListener("click", function () { requestResolve("failed"); });
    if (refs.copyBtn) refs.copyBtn.addEventListener("click", copyLink);
    if (refs.transferBtn) refs.transferBtn.addEventListener("click", transferHost);
    if (refs.leaveBtn) refs.leaveBtn.addEventListener("click", leaveRoom);
    if (refs.waitingLeaveBtn) refs.waitingLeaveBtn.addEventListener("click", leaveRoom);
    if (refs.openBtn) refs.openBtn.addEventListener("click", openRoomDialog);
    Array.prototype.forEach.call(document.querySelectorAll("[data-open-room]"), function (btn) {
      btn.addEventListener("click", openRoomDialog);
    });
    if (refs.confirmYes) refs.confirmYes.addEventListener("click", function () { closeConfirm(true); });
    if (refs.confirmNo) refs.confirmNo.addEventListener("click", function () { closeConfirm(false); });
    if (refs.confirmDialog) refs.confirmDialog.addEventListener("cancel", function (e) { e.preventDefault(); closeConfirm(false); });
    if (refs.grantedAccept) refs.grantedAccept.addEventListener("click", function () {
      if (!state.granted) return;
      if (refs.grantedDialog && refs.grantedDialog.open) refs.grantedDialog.close();
      socket.emit("host:rejoin", { roomId: state.granted.roomId, hostToken: state.granted.hostToken, version: (window.SHOTNOBYL_APP_VERSION || 1) }, function (res) {
        if (!res || !res.ok) { setNotice(errorText(res && res.error), "error"); return; }
        adoptHost(res);
        setNotice("HOST ACEPTADO", "ok");
      });
    });
    if (refs.grantedOpen) refs.grantedOpen.addEventListener("click", function () {
      if (state.grantedLink) global.location.href = state.grantedLink;
    });
    if (refs.grantedClose) refs.grantedClose.addEventListener("click", function () {
      if (refs.grantedDialog && refs.grantedDialog.open) refs.grantedDialog.close();
    });
  }

  function init(ctx) {
    hooks = ctx || {};
    refs = {
      joinScreen: q("phyJoinScreen"),
      playScreen: q("phyPlayScreen"),
      waitingScreen: q("phyWaitingScreen"),
      joinForm: q("phyJoinForm"),
      joinBtn: q("phyJoinBtn"),
      nameInput: q("phyNameInput"),
      roomInput: q("phyRoomInput"),
      joinError: q("phyJoinError"),
      joinDetected: q("phyJoinDetected"),
      joinStatus: q("phyJoinStatus"),
      createBtn: q("phyCreateBtn"),
      openBtn: q("phyBtn"),
      connection: q("phyConnection"),
      roomCode: q("phyCode"),
      phaseLabel: q("phyPhase"),
      roleLabel: q("phyRole"),
      leaderNotice: q("phyLeaderNotice"),
      leaderFlag: q("leaderFlag"),
      notice: q("phyNotice"),
      players: q("phyPlayersBar"),
      waitingList: q("phyWaitingList"),
      roomDialog: q("phyLobbyDialog"),
      hostPanel: q("phyHostPanel"),
      qr: q("phyQr"),
      qrHint: q("phyQrHint"),
      roomUrl: q("phyUrl"),
      copyBtn: q("phyCopyBtn"),
      transferControls: q("phyTransferControls"),
      transferSelect: q("phyTransferSelect"),
      transferBtn: q("phyTransferBtn"),
      leaveBtn: q("phyLeaveBtn"),
      panelToggle: q("phyPanelToggle"),
      panelBody: q("phySessionBody"),
      waitingPosition: q("phyWaitingPosition"),
      waitingCount: q("phyWaitingCount"),
      waitingTurn: q("phyWaitingTurn"),
      waitingNote: q("phyWaitingNote"),
      waitingLeaveBtn: q("phyWaitingLeaveBtn"),
      confirmDialog: q("phyConfirmDialog"),
      confirmMessage: q("phyConfirmMessage"),
      confirmYes: q("phyConfirmYes"),
      confirmNo: q("phyConfirmNo"),
      grantedDialog: q("phyHostGrantedDialog"),
      grantedLink: q("phyHostGrantedLink"),
      grantedAccept: q("phyHostGrantedAccept"),
      grantedOpen: q("phyHostGrantedOpen"),
      grantedClose: q("phyHostGrantedClose"),
      boardCanvas: q("phyBoardCanvas"),
      boardHint: q("phyBoardHint"),
      armedBtn: q("phyArmedBtn"),
      failedBtn: q("phyFailedBtn"),
      gameOver: q("phyGameOver")
    };

    if (refs.boardCanvas && global.PhygitalBoard) {
      board = new global.PhygitalBoard(refs.boardCanvas, {
        interactive: true,
        onGrab: onCubeGrab,
        onMove: onCubeMove,
        onRelease: onCubeRelease
      });
    }

    var params = new global.URLSearchParams(global.location.search || "");
    var urlRoom = normalizeRoom(params.get("room"));
    var urlHostToken = params.get("hostToken");
    var savedHost = load(KEY_HOST);
    var savedPlayer = load(KEY_PLAYER);
    var savedName = storeGet(KEY_NAME) || "";
    var sameRoomPlayer = urlRoom && savedPlayer && savedPlayer.roomId === urlRoom;
    var fromQr = params.get("join") === "1" && urlRoom && !urlHostToken;

    if (refs.nameInput) refs.nameInput.value = state.name || savedName;
    if (refs.roomInput) {
      refs.roomInput.value = urlRoom || (savedPlayer && savedPlayer.roomId) || (savedHost && savedHost.roomId) || "";
      if (urlRoom) refs.roomInput.classList.add("is-detected");
    }
    if (refs.joinDetected && urlRoom) {
      refs.joinDetected.hidden = false;
      refs.joinDetected.textContent = "CÃ“DIGO DE SALA DETECTADO: " + urlRoom +
        (sameRoomPlayer ? " Â· SESIÃ“N RECUPERADA" : " Â· CONFIRMA O CAMBIA TU NOMBRE Y UNETE");
    }

    if (urlRoom && urlHostToken) {
      state.roomId = urlRoom;
      state.hostToken = urlHostToken;
      save(KEY_HOST, { roomId: urlRoom, hostToken: urlHostToken });
    } else if (sameRoomPlayer) {
      state.roomId = urlRoom;
      state.token = savedPlayer.token;
      state.playerId = savedPlayer.playerId || "";
      state.name = savedPlayer.name || savedName;
    }

    if (SHOTNOBYL.App && SHOTNOBYL.App.setRemote) SHOTNOBYL.App.setRemote(true);
    bind();
    connect();
    showScreen(state.roomId ? "play" : "join");
    renderActions();
    /* Al llegar del QR el cÃ³digo ya estÃ¡ puesto: el nombre viene precargado
       pero se puede cambiar, y la entrada la confirma el jugador. */
    if (fromQr && !sameRoomPlayer && refs.nameInput) {
      refs.nameInput.focus();
      if (refs.nameInput.value) refs.nameInput.select();
    }
    updateConnection();
  }

  SHOTNOBYL.Phygital = {
    init: init,
    openRoomDialog: openRoomDialog,
    createRoom: createRoom,
    joinRoom: joinRoom,
    leaveRoom: leaveRoom,
    transferHost: transferHost,
    reactorUpdate: reactorUpdate,
    requestSpin: requestSpin,
    requestStop: requestStop,
    requestResolve: requestResolve,
    requestReset: requestReset,
    captureBoardImage: captureBoardImage,
    /* Compatibilidad con codigo anterior: el reloj siempre lo manda el lider. */
    turnStart: function () { requestSpin(); },
    turnStop: function () { requestStop(); },
    turnResolve: function (result) { requestResolve(result); },
    isActive: function () { return Boolean(socket && socket.connected && state.roomId); },
    hasPlayers: function () { return Boolean(state.room && (state.room.players || []).some(function (p) { return p.connected; })); },
    state: state
  };

  init();
})(window);

