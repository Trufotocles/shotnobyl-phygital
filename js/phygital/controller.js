(function (global) {
  "use strict";

  var KEY_SESSION = "shotnobyl.phygital.player";
  var KEY_NAME = "shotnobyl.phygital.name";

  var refs = {};
  var state = {
    roomId: "", playerId: "", token: "", name: "",
    room: null, connected: false, joining: false, autoRejoin: false, waiting: false
  };
  var socket = null;
  var slotTimer = null;

  function storeGet(key) { try { return global.localStorage.getItem(key); } catch (e) { return null; } }
  function storeSet(key, value) { try { global.localStorage.setItem(key, value); } catch (e) { /* noop */ } }
  function storeRemove(key) { try { global.localStorage.removeItem(key); } catch (e) { /* noop */ } }
  function loadSession() { try { return JSON.parse(storeGet(KEY_SESSION) || "null"); } catch (e) { return null; } }
  function saveSession() { if (!state.roomId || !state.token) return; storeSet(KEY_SESSION, JSON.stringify({ roomId: state.roomId, playerId: state.playerId, token: state.token, name: state.name })); }
  function clearSession() { storeRemove(KEY_SESSION); state.roomId = ""; state.playerId = ""; state.token = ""; state.room = null; }

  function normalizeRoom(value) { return String(value == null ? "" : value).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4); }
  function cleanName(value) { return String(value == null ? "" : value).trim().replace(/\s+/g, " ").slice(0, 16); }
  function pad2(value) { var n = Number(value) || 0; return n < 10 ? "0" + n : String(n); }
  var CARD_BACK = "/assets/cartas/carta_reverso.webp";
  function cardPath(cardId) { var n = Number(cardId) || 0; if (n < 1) return CARD_BACK; return "/assets/cartas/carta_" + pad2(n) + ".webp"; }
  function showError(message) { if (!refs.joinError) return; refs.joinError.textContent = message; refs.joinError.hidden = false; }
  function clearError() { if (!refs.joinError) return; refs.joinError.hidden = true; refs.joinError.textContent = ""; }
  function setJoinStatus(message) {
    if (!refs.joinStatus) return;
    if (!message) { refs.joinStatus.hidden = true; refs.joinStatus.textContent = ""; return; }
    refs.joinStatus.hidden = false; refs.joinStatus.textContent = message;
  }
  function setJoining(value) { state.joining = Boolean(value); if (refs.joinBtn) refs.joinBtn.disabled = state.joining; }
  function errorMessage(code) {
    switch (code) {
      case "room_not_found": return "SALA NO ENCONTRADA. REVISA EL CÓDIGO DEL HOST.";
      case "room_full": return "LA SALA ESTÁ LLENA (8 JUGADORES).";
      case "player_not_found": return "LA SESIÓN EXPIRÓ. VUELVE A ENTRAR.";
      default: return "NO SE PUDO ENTRAR. INTENTA DE NUEVO.";
    }
  }
  function updateConnectionLabel() {
    if (!refs.connectionLabel) return;
    refs.connectionLabel.textContent = state.connected ? "CONECTADO" : "SIN CONEXIÓN";
    refs.connectionLabel.classList.toggle("is-offline", !state.connected);
  }

  function initRefs() {
    refs.joinScreen = document.getElementById("joinScreen");
    refs.playScreen = document.getElementById("playScreen");
    refs.joinForm = document.getElementById("joinForm");
    refs.joinBtn = document.getElementById("joinBtn");
    refs.nameInput = document.getElementById("nameInput");
    refs.roomInput = document.getElementById("roomInput");
    refs.joinError = document.getElementById("joinError");
    refs.joinStatus = document.getElementById("joinStatus");
    refs.roomLabel = document.getElementById("roomLabel");
    refs.connectionLabel = document.getElementById("connectionLabel");
    refs.phaseChip = document.getElementById("phaseChip");
    refs.youLabel = document.getElementById("youLabel");
    refs.note = document.getElementById("note");
    refs.playerList = document.getElementById("playerList");
    refs.leaveBtn = document.getElementById("leaveBtn");
    refs.coreOrb = document.getElementById("coreOrb");
    refs.tempValue = document.getElementById("tempValue");
    refs.radValue = document.getElementById("radValue");
    refs.tempBar = document.getElementById("tempBar");
    refs.radBar = document.getElementById("radBar");
    refs.levelName = document.getElementById("levelName");
    refs.trackSpot = document.getElementById("trackSpot");
    refs.trackSpotText = document.querySelector(".track__spot-text");
    refs.reactorStatus = document.getElementById("reactorStatus");
    refs.reactorTrack = document.getElementById("reactorTrack");
    refs.cardImg = document.getElementById("patternCard");
    refs.spinBtn = document.getElementById("spinBtn");
    refs.stopBtn = document.getElementById("stopBtn");
    refs.hubBtn = document.getElementById("hubBtn");
    refs.hubText = document.getElementById("hubText");
    refs.waitNote = document.getElementById("waitNote");
    refs.resultPop = document.getElementById("resultPop");
    refs.resultPopCard = document.querySelector(".ctl-result-pop__card");
    refs.buildScreen = document.getElementById("buildScreen");
    refs.buildRoomLabel = document.getElementById("buildRoomLabel");
    refs.buildPhaseChip = document.getElementById("buildPhaseChip");
    refs.buildYouLabel = document.getElementById("buildYouLabel");
    refs.buildCardImg = document.getElementById("buildCardImg");
    refs.buildCardNum = document.getElementById("buildCardNum");
    refs.buildTimerSub = document.getElementById("buildTimerSub");
    refs.buildSpinner = document.getElementById("buildSpinner");
    refs.buildSpinnerImg = document.getElementById("buildSpinnerImg");
    refs.buildBoardBadge = document.querySelector("#buildScreen .ctl-board__badge");
    refs.buildStopBtn = document.getElementById("buildStopBtn");
    refs.resolveSheet = document.getElementById("resolveSheet");
    refs.resolveCardImg = document.getElementById("resolveCardImg");
    refs.resolveCardNum = document.getElementById("resolveCardNum");
    refs.resolveArmed = document.getElementById("resolveArmed");
    refs.resolveFailed = document.getElementById("resolveFailed");
    refs.cardView = document.getElementById("cardView");
    refs.cardViewImg = document.getElementById("cardViewImg");
    refs.cardViewNum = document.getElementById("cardViewNum");
    refs.cardViewClose = document.getElementById("cardViewClose");
    refs.cardNum = document.getElementById("cardNum");
    refs.cardStatus = document.getElementById("cardStatus");
    refs.cardStage = document.getElementById("cardStage");
    refs.waitingScreen = document.getElementById("waitingScreen");
    refs.waitingTurn = document.getElementById("waitingTurn");
    refs.waitingPosition = document.getElementById("waitingPosition");
    refs.waitingCount = document.getElementById("waitingCount");
    refs.waitingNote = document.getElementById("waitingNote");
    refs.waitingLeaveBtn = document.getElementById("waitingLeaveBtn");
    refs.hostGranted = document.getElementById("hostGranted");
    refs.hostGrantedLink = document.getElementById("hostGrantedLink");
    refs.hostOpenBtn = document.getElementById("hostOpenBtn");
    refs.hostGrantedClose = document.getElementById("hostGrantedClose");
  }

  function connect() {
    if (typeof global.io !== "function") { showError("NO SE PUDO CARGAR SOCKET.IO."); return; }
    socket = global.io({ reconnection: true, reconnectionDelay: 700, reconnectionDelayMax: 4000, timeout: 8000 });
    socket.on("connect", function () {
      state.connected = true; updateConnectionLabel();
      var saved = loadSession();
      if (saved && saved.token && saved.roomId) {
        state.roomId = saved.roomId; state.token = saved.token; state.playerId = saved.playerId || "";
        state.name = saved.name || ""; state.autoRejoin = true;
        doRejoin();
      }
    });
    socket.on("disconnect", function () { state.connected = false; updateConnectionLabel(); });
    socket.on("connect_error", function () { state.connected = false; updateConnectionLabel(); });
    socket.on("room:state", function (room) { applyRoom(room); });
    socket.on("player:joined", function (p) { if (p && p.id !== state.playerId && refs.note) refs.note.textContent = p.name + " SE UNIÓ"; });
    socket.on("player:left", function (p) { if (p && p.id !== state.playerId && refs.note) refs.note.textContent = p.name + " SALIÓ"; });
    socket.on("player:kicked", function () { clearSession(); showJoinScreen(); showError("FUISTE EXPULSADO DE LA SALA POR EL HOST."); setJoinStatus(""); });
    socket.on("player:replaced", function () { clearSession(); showJoinScreen(); showError("LA PANTALLA HOST TOMÓ TU SESIÓN. SIQUIE EN /CONTROL SI QUIERES VOLVER A ENTRAR."); setJoinStatus(""); });
    socket.on("player:promoted", function (payload) {
      if (!payload) return;
      state.waiting = false;
      state.playerId = payload.playerId;
      state.token = payload.token;
      saveSession();
      if (payload.state) applyRoom(payload.state);
      showPlay();
      if (refs.note) refs.note.textContent = "ENTRASTE A LA PARTIDA";
    });
    socket.on("waiting:joined", function (p) { if (refs.waitingNote && p && p.name !== state.name) refs.waitingNote.textContent = p.name + " SE UNIÓ A LA ESPERA"; });
    socket.on("waiting:left", function () { renderWaiting(); });
    socket.on("host:changed", function (payload) { if (payload && payload.state) applyRoom(payload.state); });
    socket.on("host:granted", onHostGranted);
    socket.on("host:disconnected", function () { if (refs.note) refs.note.textContent = "HOST DESCONECTADO"; });
    socket.on("reactor:state", onReactorState);
    socket.on("turn:started", onTurnStarted);
    socket.on("turn:stopped", onTurnStopped);
    socket.on("turn:resolved", onTurnResolved);
  }

  function applyRoom(room) {
    if (!room) return;
    if (!refs.buildScreen) refs.buildScreen = document.getElementById("buildScreen");
    if (!refs.resultPop) refs.resultPop = document.getElementById("resultPop");
    state.room = room;
    state.phase = room.phase || "lobby";
    state.cardId = (room.turn && room.turn.cardId) ? room.turn.cardId : 0;
    if (refs.roomLabel) refs.roomLabel.textContent = room.id || state.roomId || "----";
    if (refs.phaseChip) { refs.phaseChip.dataset.phase = state.phase; refs.phaseChip.textContent = state.phase === "building" ? "ARMANDO" : state.phase === "frozen" ? "DETENIDO" : state.phase === "resolved" ? "RESUELTO" : "EN ESPERA"; }
    if (refs.youLabel) refs.youLabel.textContent = state.name + (state.room.leaderId === state.playerId ? " · LÍDER" : "");
    if (refs.note) refs.note.textContent = state.phase === "building" ? "MUEVE LOS CUBOS · ARMA EL PATRÓN" : state.phase === "frozen" ? "TABLERO CONGELADO · RESOLVIENDO" : state.phase === "resolved" ? "TURNO RESUELTO" : "ESPERANDO AL HOST";
    renderPlayers();
    renderControls();
    updateBuildView();
    if (refs.cardImg) { var csrc = cardPath(state.cardId); if (refs.cardImg.getAttribute("src") !== csrc) refs.cardImg.setAttribute("src", csrc); }
    if (refs.cardNum) refs.cardNum.textContent = state.cardId > 0 ? pad2(state.cardId) + " / 28" : "- / 28";
    if (refs.cardStatus) refs.cardStatus.textContent = state.cardId > 0 ? "CARTA ACTIVA" : "ESPERANDO GIRO";
    if (refs.cardStage) refs.cardStage.dataset.state = state.cardId > 0 ? "active" : "idle";
    if (state.waiting) renderWaiting();
  }

  function renderReactor(payload) {
    if (!payload) return;
    var color = payload.color || "#e8e337";
    var level = payload.level != null ? payload.level : 4;
    if (refs.coreOrb) { refs.coreOrb.dataset.level = String(level); refs.coreOrb.style.setProperty("--core-color", color); }
    if (refs.tempValue) refs.tempValue.textContent = payload.temp != null ? payload.temp : 350;
    if (refs.radValue) refs.radValue.textContent = payload.rad != null ? Number(payload.rad).toFixed(1) : "12.0";
    if (refs.tempBar) refs.tempBar.style.width = (payload.tempPct || 44) + "%";
    if (refs.radBar) refs.radBar.style.width = (payload.radPct || 30) + "%";
    if (refs.levelName) refs.levelName.textContent = payload.zone || "ZONA NEUTRA";
    if (refs.trackSpotText) refs.trackSpotText.textContent = (level < 10 ? "0" + level : level);
    if (refs.trackSpot && refs.reactorTrack) {
      (function (lvl) {
        global.requestAnimationFrame(function () {
          var cells = refs.reactorTrack.querySelectorAll(".track__cell");
          if (cells.length && cells[lvl]) {
            var cell = cells[lvl];
            refs.trackSpot.style.left = (cell.offsetLeft + cell.offsetWidth / 2) + "px";
          }
        });
      })(level);
    }
    if (refs.reactorStatus) {
      var status = level === 0 ? "FUSIÓN" : level <= 2 ? "CRÍTICO" : level === 3 ? "ALARMA" : level <= 5 ? "ESTABLE" : level < 8 ? "ÓPTIMO" : "VICTORIA";
      var statusEl = refs.reactorStatus.querySelector("span");
      if (statusEl) statusEl.textContent = status;
      refs.reactorStatus.dataset.status = level === 0 ? "critical" : level <= 2 ? "critical" : level === 3 ? "failure" : level <= 5 ? "stable" : "success";
    }
    if (refs.reactorTrack) {
      var cells = refs.reactorTrack.querySelectorAll(".track__cell");
      cells.forEach(function (cell, idx) { cell.classList.toggle("is-active", idx === level); });
    }
    var ticks = document.querySelector(".stat__ticks");
    if (ticks) {
      var tickEls = ticks.children;
      for (var ti = 0; ti < tickEls.length; ti++) {
        tickEls[ti].classList.toggle("is-on", ti <= level);
      }
    }
  }
  function onReactorState(payload) {
    if (!payload) return;
    renderReactor(payload);
  }

  function onTurnStarted(payload) {
    if (state.waiting) { renderWaiting(); return; }
    state.phase = "building"; state.lastPhase = "building";
    if (payload && payload.turn && payload.turn.cardId) { state.cardId = payload.turn.cardId; }
    else if (payload && payload.cardId) { state.cardId = payload.cardId; }
    if (!refs.buildScreen) refs.buildScreen = document.getElementById("buildScreen");
    if (!refs.cardImg) refs.cardImg = document.getElementById("patternCard");
    if (refs.cardImg) refs.cardImg.setAttribute("src", cardPath(state.cardId));
    if (refs.cardNum) refs.cardNum.textContent = state.cardId > 0 ? pad2(state.cardId) + " / 28" : "- / 28";
    if (refs.cardStatus) refs.cardStatus.textContent = "CARTA ACTIVA";
    if (refs.cardStage) refs.cardStage.dataset.state = "active";
    // Girar la ruleta (perinola) igual que el Jugador 1
    try {
      if (global.SHOTNOBYL && SHOTNOBYL.Perinola) {
        SHOTNOBYL.Perinola.build();
        SHOTNOBYL.Perinola.start({ onTick: function(){}, onBrake: function(){}, onResolve: function(){} });
      }
    } catch (e) { /* noop */ }
    // Mostrar el overlay de construccion (cubos) encima
    if (refs.buildScreen) refs.buildScreen.hidden = false;
    renderControls();
    updateBuildView();
  }
  function onTurnStopped() {
    if (state.waiting) { renderWaiting(); return; }
    state.phase = "frozen"; state.lastPhase = "frozen";
    try { if (global.SHOTNOBYL && SHOTNOBYL.Perinola) SHOTNOBYL.Perinola.stop(); } catch (e) {}
    if (refs.cardStatus) refs.cardStatus.textContent = "DETENIDO";
    renderControls();
    updateBuildView();
  }
  function onTurnResolved(payload) {
    if (state.waiting) { renderWaiting(); return; }
    state.phase = "resolved"; state.lastPhase = "resolved";
    try { if (global.SHOTNOBYL && SHOTNOBYL.Perinola) SHOTNOBYL.Perinola.stop(); } catch (e) {}
    var result = payload && payload.result;
    if (!refs.resultPop) refs.resultPop = document.getElementById("resultPop");
    if (result === "armed") { showResultPop(true); }
    else if (result === "failed") { showResultPop(false); }
    else { if (refs.resultPop) refs.resultPop.hidden = false; }
    if (refs.cardStatus) refs.cardStatus.textContent = "RESUELTO";
    renderControls();
    updateBuildView();
    if (refs.resultPop) refs.resultPop.hidden = false;
  }
  function isLeader() { return Boolean(state.room && state.room.leaderId === state.playerId); }
  function renderControls() {
    var leader = isLeader();
    var phase = state.phase;
    var canSpin = leader && phase !== "building" && phase !== "frozen" && phase !== "resolved";
    var canStop = leader && phase === "building";
    if (refs.spinBtn) refs.spinBtn.hidden = !canSpin;
    if (refs.stopBtn) refs.stopBtn.hidden = !canStop;
    if (refs.hubBtn) refs.hubBtn.disabled = !leader;
    if (refs.hubText) refs.hubText.textContent = phase === "building" ? "PARA" : "GIRA";
    if (refs.waitNote) {
      refs.waitNote.hidden = leader;
      if (!leader) refs.waitNote.textContent = "EL LIDER CONTROLA EL RELOJ";
    }
    if (refs.youLabel) refs.youLabel.textContent = state.name + (leader ? " · LIDER" : "");
  }
  function showResultPop(success) {
    if (!refs.resultPop) return;
    var card = refs.resultPopCard;
    if (card) {
      function q(k) { return card.querySelector('[data-pop="' + k + '"]'); }
      var stamp = q("stamp"); if (stamp) { stamp.textContent = success ? "EXITO" : "FALLO"; stamp.className = "result-card__stamp" + (success ? " is-success" : " is-fail"); }
      var title = q("title"); if (title) title.textContent = success ? "PATRON ARMADO" : "TODOS BEBEN";
      var desc = q("desc"); if (desc) desc.textContent = success ? "Nadie bebe. Medidor +1." : "Todos beben. Medidor -1.";
      var delta = q("delta"); if (delta) delta.textContent = success ? "NUCLEO +1" : "NUCLEO -1";
      var face = q("face"); if (face) face.src = success ? "assets/caras/cara_6_sq.png" : "assets/caras/cara_5_sq.png";
      var kicker = q("kicker"); if (kicker) kicker.textContent = "RELOJ ATOMICO DETENIDO";
    }
    refs.resultPop.hidden = false;
    global.setTimeout(function () { if (refs.resultPop) refs.resultPop.hidden = true; }, 3500);
  }
  function updateBuildView() {
    if (!refs.buildScreen) return;
    var isBuilding = state.phase === "building";
    var isFrozen = state.phase === "frozen";
    refs.buildScreen.hidden = !isBuilding;
    if (isBuilding) {
      if (refs.buildRoomLabel) refs.buildRoomLabel.textContent = (state.room && state.room.id) ? state.room.id : state.roomId;
      if (refs.buildPhaseChip) { refs.buildPhaseChip.dataset.phase = "building"; refs.buildPhaseChip.textContent = "ARMANDO"; }
      if (refs.buildYouLabel) refs.buildYouLabel.textContent = state.name + (isLeader() ? " · LIDER" : "");
      if (refs.buildCardImg) refs.buildCardImg.src = cardPath(state.cardId);
      if (refs.buildCardNum) refs.buildCardNum.textContent = state.cardId ? pad2(state.cardId) + " / 28" : "REVERSO";
      if (refs.buildBoardBadge) refs.buildBoardBadge.textContent = "MESA DE ARMADO";
      if (state.reactor) renderReactor(state.reactor);
      startSlotMachine();
      if (refs.buildStopBtn) refs.buildStopBtn.hidden = !isLeader();
    } else {
      stopSlotMachine();
    }
    /* La decisión del líder aparece al parar, nunca mientras se arma. */
    if (isFrozen && isLeader()) openResolveSheet();
    else if (refs.resolveSheet) refs.resolveSheet.hidden = true;
  }
  function startSlotMachine() {
    if (slotTimer) return;
    if (!refs.buildSpinnerImg) return;
    var faces = [1, 2, 3, 4, 5, 6];
    var idx = 0;
    if (refs.buildSpinner) refs.buildSpinner.classList.add("is-spinning");
    slotTimer = global.setInterval(function () {
      idx = (idx + 1) % faces.length;
      refs.buildSpinnerImg.src = "/assets/caras/cara_" + faces[idx] + "_sq.png";
    }, 60);
  }
  function stopSlotMachine() {
    if (slotTimer) { global.clearInterval(slotTimer); slotTimer = null; }
    if (refs.buildSpinner) refs.buildSpinner.classList.remove("is-spinning");
  }
  function openResolveSheet() {
    if (!refs.resolveSheet) return;
    if (refs.resolveCardImg) refs.resolveCardImg.src = cardPath(state.cardId);
    if (refs.resolveCardNum) refs.resolveCardNum.textContent = state.cardId ? "CARTA " + pad2(state.cardId) + " / 28" : "REVERSO";
    refs.resolveSheet.hidden = false;
  }
  function closeResolveSheet() { if (refs.resolveSheet) refs.resolveSheet.hidden = true; }
  function openCardView() {
    if (!refs.cardView) return;
    if (refs.cardViewImg) refs.cardViewImg.src = cardPath(state.cardId);
    if (refs.cardViewNum) refs.cardViewNum.textContent = state.cardId ? "CARTA " + pad2(state.cardId) + " / 28" : "REVERSO";
    refs.cardView.hidden = false; document.body.style.overflow = "hidden";
  }
  function closeCardView() {
    if (!refs.cardView) return;
    refs.cardView.hidden = true; document.body.style.overflow = "";
  }
  function renderPlayers() {
    if (!refs.playerList || !state.room) return;
    refs.playerList.textContent = "";
    var players = state.room.players || [];
    var frag = document.createDocumentFragment();
    for (var i = 0; i < players.length; i++) {
      var player = players[i];
      var row = document.createElement("div");
      row.className = "ctl-player" + (player.connected ? "" : " is-offline");
      var dot = document.createElement("i");
      dot.style.setProperty("--player-color", player.color || "#f2ebd8");
      var name = document.createElement("strong");
      name.textContent = player.name + (player.id === state.playerId ? " (TÚ)" : "");
      row.appendChild(dot); row.appendChild(name);
      if (player.isLeader) { var tag = document.createElement("em"); tag.textContent = "LÍDER"; row.appendChild(tag); }
      frag.appendChild(row);
    }
    refs.playerList.appendChild(frag);
  }

  function doJoin(roomId, name) {
    if (!socket) return;
    socket.emit("player:join", { roomId: roomId, name: name }, function (res) {
      setJoining(false);
      if (!res || !res.ok) { showError(errorMessage(res && res.error)); setJoinStatus(""); return; }
      state.roomId = roomId; state.playerId = res.playerId; state.token = res.token; state.name = name; state.autoRejoin = false;
      state.waiting = Boolean(res.waiting);
      saveSession(); clearError(); setJoinStatus("");
      applyRoom(res.state);
      if (state.waiting) showWaiting(); else showPlay();
    });
  }
  function doRejoin() {
    if (!socket || !state.roomId || !state.token) return;
    socket.emit("player:rejoin", { roomId: state.roomId, token: state.token }, function (res) {
      if (!res || !res.ok) {
        var savedName = state.name || storeGet(KEY_NAME) || "";
        clearSession(); showJoinScreen();
        if (refs.roomInput) refs.roomInput.value = state.roomId;
        setJoinStatus(""); setJoining(false);
        if (savedName && refs.nameInput) refs.nameInput.value = savedName;
        showError(errorMessage(res && res.error)); return;
      }
      state.playerId = res.playerId; state.token = res.token; state.autoRejoin = false;
      state.waiting = Boolean(res.waiting);
      saveSession(); applyRoom(res.state);
      if (state.waiting) showWaiting(); else showPlay();
      setJoinStatus(""); clearError();
    });
  }

  function hideWaiting() { if (refs.waitingScreen) refs.waitingScreen.hidden = true; }

  function renderWaiting() {
    if (!refs.waitingScreen) return;
    var room = state.room || {};
    var list = room.waiting || [];
    var me = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === state.playerId) { me = list[i]; break; }
    if (refs.waitingTurn) refs.waitingTurn.textContent = pad2((room.turn && room.turn.number) || 0);
    if (refs.waitingPosition) refs.waitingPosition.textContent = String(me ? me.position : (state.waitingPosition || 1));
    if (refs.waitingCount) refs.waitingCount.textContent = String(list.length || 1);
    if (refs.waitingNote) {
      refs.waitingNote.textContent = room.phase === "lobby"
        ? "ESPERANDO UNA PLAZA EN EL LOBBY"
        : "ESPERANDO A QUE TERMINE EL TURNO";
    }
  }

  function showWaiting() {
    refs.joinScreen.hidden = true;
    refs.playScreen.hidden = true;
    if (refs.buildScreen) refs.buildScreen.hidden = true;
    if (refs.waitingScreen) refs.waitingScreen.hidden = false;
    setJoining(false); clearError();
    renderWaiting();
  }

  function showJoinScreen() {
    refs.playScreen.hidden = true;
    refs.joinScreen.hidden = false;
    hideWaiting();
    if (refs.roomInput) refs.roomInput.value = state.roomId || "";
    setJoining(false); updateConnectionLabel();
  }
  function showPlay() {
    refs.joinScreen.hidden = true;
    refs.playScreen.hidden = false;
    hideWaiting();
    setJoining(false); clearError();
    if (state.room) applyRoom(state.room);
  }

  function onHostGranted(payload) {
    if (!payload) return;
    try {
      global.localStorage.setItem("shotnobyl.phygital.host", JSON.stringify({ roomId: payload.roomId, hostToken: payload.hostToken }));
    } catch (e) { /* noop */ }
    var link = payload.link || ("/?room=" + payload.roomId + "&hostToken=" + payload.hostToken);
    if (global.location && global.location.origin && link.charAt(0) === "/") link = global.location.origin + link;
    state.hostLink = link;
    if (refs.hostGrantedLink) refs.hostGrantedLink.textContent = link;
    if (refs.hostGranted) refs.hostGranted.hidden = false;
  }

  function requestSpin() {
    if (!socket || !socket.connected) return;
    socket.emit("leader:spin", function (res) {
      if (!res || !res.ok) { if (refs.note) refs.note.textContent = "NO SE PUDO GIRAR"; }
    });
  }
  function requestStop() {
    if (!socket || !socket.connected) return;
    socket.emit("leader:stop", function (res) {
      if (!res || !res.ok) { if (refs.note) refs.note.textContent = "NO SE PUDO DETENER"; }
    });
  }
  function requestResolve(result) {
    if (!socket || !socket.connected) return;
    socket.emit("leader:resolve", { result: result }, function (res) {
      if (!res || !res.ok) { if (refs.note) refs.note.textContent = "NO SE PUDO REPORTAR"; }
    });
  }
  function bindUi() {
    refs.joinForm.addEventListener("submit", function (event) {
      event.preventDefault();
      if (state.joining) return;
      var name = cleanName(refs.nameInput.value) || "JUGADOR";
      var roomId = normalizeRoom(refs.roomInput.value);
      if (roomId.length !== 4) { showError("EL CÓDIGO DE SALA TIENE 4 CARACTERES."); refs.roomInput.focus(); return; }
      clearError(); state.name = name; storeSet(KEY_NAME, name);
      setJoinStatus("ENTRANDO EN LA SALA " + roomId + "...");
      setJoining(true); doJoin(roomId, name);
    });
    refs.roomInput.addEventListener("input", function () {
      var cursor = refs.roomInput.selectionStart;
      refs.roomInput.value = normalizeRoom(refs.roomInput.value);
      if (cursor != null) refs.roomInput.setSelectionRange(cursor, cursor);
    });
    if (refs.cardViewClose) refs.cardViewClose.addEventListener("click", closeCardView);
    if (refs.cardView) refs.cardView.addEventListener("click", function (event) { if (event.target === refs.cardView) closeCardView(); });
    if (refs.cardImg) refs.cardImg.addEventListener("click", openCardView);
    if (refs.leaveBtn) {
      refs.leaveBtn.addEventListener("click", function () {
        if (!socket || !state.roomId) return;
        socket.emit("player:leave", {}, function () {
          clearSession(); showJoinScreen(); clearError();
          if (refs.note) refs.note.textContent = "SALISTE DE LA SALA";
        });
      });
    }
    if (refs.waitingLeaveBtn) refs.waitingLeaveBtn.addEventListener("click", function () {
      if (!socket || !state.roomId) return;
      var roomId = state.roomId;
      socket.emit("player:leave", {}, function () {
        clearSession(); showJoinScreen(); clearError();
        if (refs.roomInput) refs.roomInput.value = roomId;
      });
    });
    if (refs.hostOpenBtn) refs.hostOpenBtn.addEventListener("click", function () {
      if (state.hostLink) global.location.href = state.hostLink;
    });
    if (refs.hostGrantedClose) refs.hostGrantedClose.addEventListener("click", function () {
      if (refs.hostGranted) refs.hostGranted.hidden = true;
    });
    var hubBtn = document.getElementById("hubBtn");
    if (hubBtn) hubBtn.addEventListener("click", function () {
      if (state.phase === "building") requestStop();
      else requestSpin();
    });
    var spinBtn = document.getElementById("spinBtn");
    if (spinBtn) spinBtn.addEventListener("click", requestSpin);
    var stopBtn = document.getElementById("stopBtn");
    if (stopBtn) stopBtn.addEventListener("click", requestStop);
    if (refs.buildStopBtn) refs.buildStopBtn.addEventListener("click", requestStop);
    var resolveArmed = document.getElementById("resolveArmed");
    if (resolveArmed) resolveArmed.addEventListener("click", function () { requestResolve("armed"); });
    var resolveFailed = document.getElementById("resolveFailed");
    if (resolveFailed) resolveFailed.addEventListener("click", function () { requestResolve("failed"); });
  }

  function init() {
    initRefs();
    var params = new URLSearchParams(global.location.search || "");
    var roomParam = normalizeRoom(params.get("room"));
    var saved = loadSession();
    var savedName = storeGet(KEY_NAME) || "";
    if (savedName && refs.nameInput) refs.nameInput.value = savedName;
    if (roomParam && refs.roomInput) refs.roomInput.value = roomParam;
    else if (saved && saved.roomId && refs.roomInput) refs.roomInput.value = saved.roomId;
    // Create reactor track cells
    if (refs.reactorTrack) {
      var cellsContainer = refs.reactorTrack.querySelector(".track__cells");
      if (!cellsContainer) cellsContainer = refs.reactorTrack;
      cellsContainer.textContent = "";
      var levels = (global.SHOTNOBYL && SHOTNOBYL.CONFIG && SHOTNOBYL.CONFIG.levels) || [];
      for (var ci = 0; ci < 9; ci++) {
        var cell = document.createElement("div");
        cell.className = "track__cell";
        if (levels[ci]) {
          cell.style.setProperty("--cell-color", levels[ci].color);
          var num = document.createElement("span");
          num.className = "track__cell-num";
          num.textContent = (ci < 10 ? "0" + ci : String(ci));
          cell.appendChild(num);
          var bar = document.createElement("span");
          bar.className = "track__cell-bar";
          cell.appendChild(bar);
          var name = document.createElement("span");
          name.className = "track__cell-name";
          name.textContent = levels[ci].zone;
          cell.appendChild(name);
        }
        cellsContainer.appendChild(cell);
      }
    }
    bindUi(); updateConnectionLabel();
    var canAutoRejoin = saved && saved.token && saved.roomId && (!roomParam || roomParam === saved.roomId);
    if (canAutoRejoin) {
      state.roomId = saved.roomId; state.playerId = saved.playerId || ""; state.token = saved.token;
      state.name = saved.name || savedName || "JUGADOR"; state.autoRejoin = true;
      setJoinStatus("RECONECTANDO CON LA SALA " + saved.roomId + "...");
    }
    connect();
  }

  init();
})(window);
