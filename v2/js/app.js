(function (global) {
  "use strict";

  var SHOTNOBYL = global.SHOTNOBYL;
  var CONFIG = SHOTNOBYL.CONFIG;
  var util = SHOTNOBYL.util;
  var el = util.el;

  var body = document.body;

  /* En móvil el giro fija la vista entre el reloj y la mesa de armado. */
  function setSpinning(on) {
    var root = document.documentElement;
    body.classList.toggle("is-spinning", on);
    if (on && global.matchMedia && global.matchMedia("(max-width: 720px)").matches) {
      var panel = document.querySelector(".panel--perinola");
      if (panel && global.scrollTo) {
        var top = panel.getBoundingClientRect().top + (global.scrollY || global.pageYOffset || 0);
        var previous = root ? root.style.scrollBehavior : "";
        if (root) root.style.scrollBehavior = "auto";
        /* La cabecera de sala ya está oculta: se coloca el panel y luego se
           bloquea el scroll con esa posición. */
        global.scrollTo(0, Math.max(0, top - 4));
        if (root) root.style.scrollBehavior = previous;
      }
    }
    if (root) root.classList.toggle("is-spinning-lock", on);
  }

  var els = {
    reset2: el("resetBtn2"),
    rules: el("rulesBtn"),
    timeDisplay: el("timeDisplay"),
    timeSub: el("timeSub"),
    ring: el("timerRing"),
    reelTimerFill: el("reelTimerFill"),
    reelStopBtn: el("reelStopBtn"),
    hubBtn: el("hubBtn"),
    hub: el("hubText"),
    cardStage: el("cardStage"),
    cardImg: el("patternCard"),
    cardNum: el("cardNum"),
    cardStatus: el("cardStatus"),
    statusP: el("perinolaStatus"),
    result: el("resultCard"),
    stamp: el("resultStamp"),
    faceImg: el("resultFaceImg"),
    kicker: el("resultKicker"),
    title: el("resultTitle"),
    desc: el("resultDesc"),
    rTime: el("resultTime"),
    rDelta: el("resultDelta"),
    resultPop: el("resultPop"),
    resultPopCard: el("resultPopCard"),
    sumWins: el("sumWins"),
    sumFails: el("sumFails"),
    logList: el("logList"),
    logEmpty: el("logEmpty"),
    logWins: el("logWins"),
    logFails: el("logFails"),
    logTurn: el("logTurn"),
    toast: el("toast"),
    sr: el("srStatus"),
    rulesDlg: el("rulesDialog"),
    winDlg: el("winDialog"),
    loseDlg: el("loseDialog"),
    winTurns: el("winTurns"),
    winWins: el("winWins"),
    winStreak: el("winStreak"),
    patternDlg: el("patternDialog"),
    patternYes: el("patternYes"),
    patternNo: el("patternNo"),
    patternDlgCard: el("patternDlgCard"),
    loseTurns: el("loseTurns"),
    loseFails: el("loseFails"),
    loseStreak: el("loseStreak"),
    boot: el("boot"),
    activationWall: el("activationWall"),
    activationCode: el("activationCode"),
    activationBtn: el("activationBtn"),
    activationError: el("activationError")
  };

  var state = {
    phase: "idle",
    turn: 1,
    wins: 0,
    fails: 0,
    streak: 0,
    maxStreak: 0,
    turns: 0,
    record: 0,
    /* Mazo de cartas de la sesión: sin repetir hasta agotarse. */
    deck: [],
    /* Carta de patrón activa: la 28 cierra la sesión con TODOS BEBEN. */
    card: 0,
    /* Contador de cartas jugadas de las 28 (para el indicador de arriba). */
    cardsPlayed: 0,
    /* Registro de turnos anteriores (más reciente primero). */
    log: []
  };

  var toastTimer = 0;
  var pendingRes = null;

  /* Modo phygital: el servidor manda carta, duración, cara y resultado. */
  var remote = false;
  var isLeader = false;
  var isHost = false;
  var remote = false;
  var lastTurn = null;
  /* Evita que la frenada local vuelva a enviar un stop ya enviado por el hub. */
  var stopSent = false;

  var soundOn = true;

  /* Sonidos reales (mp3) por situación. El giro se reproduce en bucle sin
     fundido (corte abrupto + empalme) y se corta al resolverse el turno. */
  var SFX = {
    win: "/assets/sonidos/ganaste.mp3",
    success: "/assets/sonidos/patron_armado.mp3",
    fail: "/assets/sonidos/patron_fallido.mp3",
    lose: "/assets/sonidos/pierde.mp3",
    rotation: "/assets/sonidos/rotacion.mp3",
    countdown: "/assets/sonidos/ultimos_4_segundos.mp3"
  };

  var sfx = {
    rotation: null,
    countdown: null,
    end: null,
    countdownPlayed: false,
    play: function (url) {
      if (!soundOn) return null;
      try {
        var a = new Audio(url);
        var pr = a.play();
        if (pr && pr.catch) pr.catch(function () {});
        return a;
      } catch (e) {
        return null;
      }
    },
    playRotation: function () {
      this.stopRotation();
      if (!soundOn) return;
      try {
        var a = new Audio(SFX.rotation);
        a.loop = false;
        /* Sin fundido: corta justo antes del desvanecido y empalma con el inicio. */
        a.addEventListener("timeupdate", function () {
          if (a.duration && a.currentTime >= a.duration * 0.85) {
            a.currentTime = a.duration * 0.08;
          }
        });
        var pr = a.play();
        if (pr && pr.catch) pr.catch(function () {});
        this.rotation = a;
      } catch (e) {}
    },
    stopRotation: function () {
      if (this.rotation) {
        try { this.rotation.pause(); } catch (e) {}
        this.rotation = null;
      }
    },
    playCountdown: function () {
      if (!soundOn || this.countdownPlayed) return;
      this.countdownPlayed = true;
      this.stopCountdown();
      this.countdown = this.play(SFX.countdown);
    },
    stopCountdown: function () {
      if (this.countdown) {
        try { this.countdown.pause(); } catch (e) {}
        this.countdown = null;
      }
    },
    playEnd: function (url) {
      this.stopEnd();
      this.end = this.play(url);
    },
    stopEnd: function () {
      if (this.end) {
        try { this.end.pause(); } catch (e) {}
        this.end = null;
      }
    }
  };

  function setStatus(chip, code, text) {
    chip.dataset.status = code;
    util.qs("span", chip).textContent = text;
  }

  function toast(msg, kind) {
    els.toast.textContent = msg;
    els.toast.className = "toast is-visible" + (kind ? " is-" + kind : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove("is-visible");
    }, 2600);
  }

  function announce(msg) {
    els.sr.textContent = msg;
  }

  /* Cambia el color del temporizador (anillo redondo + barra del carrete). */
  function setTimerColor(color) {
    if (els.ring) els.ring.style.stroke = color;
    if (els.reelTimerFill) els.reelTimerFill.style.backgroundColor = color;
  }

  function setPhase(phase) {
    state.phase = phase;
    body.dataset.state = phase;
    var over = phase === "gameover";
    var frozen = phase === "resolving" || phase === "awaiting" || phase === "frozen";

    /* El icono central inicia el turno y también lo detiene. */
    if (els.hubBtn) {
      els.hubBtn.disabled = over || frozen || (remote && !isLeader);
      els.hubBtn.classList.toggle("is-armed", phase === "running");
      els.hubBtn.setAttribute(
        "aria-label",
        phase === "running"
          ? "Detener el reloj atómico — parar turno"
          : phase === "awaiting"
            ? "El reloj atómico está detenido: responde si el patrón quedó armado"
            : "Girar el reloj atómico — iniciar turno"
      );
    }
  }

  function renderStats() {
    if (els.sumWins) els.sumWins.textContent = String(state.wins);
    if (els.sumFails) els.sumFails.textContent = String(state.fails);
    if (els.logWins) els.logWins.textContent = String(state.wins);
    if (els.logFails) els.logFails.textContent = String(state.fails);
    if (els.logTurn) els.logTurn.textContent = String(state.turn);
  }

  function hideResult() {
    els.result.hidden = true;
  }

  /* Popup de resultado: el mismo contenido que la tarjeta, 2,5 s en pantalla. */
  var popTimer = 0;

  function fillPopup(o) {
    var pop = els.resultPop;
    var card = els.resultPopCard;
    if (!pop || !card) return;

    var q = function (k) { return card.querySelector('[data-pop="' + k + '"]'); };
    card.className = "result-card result-card--pop " + (o.ok ? "is-success" : "is-fail");
    if (q("stamp")) q("stamp").textContent = o.stamp;
    if (q("kicker")) q("kicker").textContent = o.kicker;
    if (q("title")) q("title").textContent = o.title;
    if (q("desc")) q("desc").textContent = o.desc;
    if (q("time")) q("time").textContent = o.time;
    if (q("delta")) q("delta").textContent = o.delta;

    var face = q("face");
    if (face) {
      if (o.img) {
        face.src = o.img;
        face.style.display = "";
      } else {
        face.style.display = "none";
      }
    }

    pop.hidden = false;
    card.classList.remove("is-in");
    void card.offsetWidth; /* reinicia la animación de entrada */
    card.classList.add("is-in");

    clearTimeout(popTimer);
    popTimer = setTimeout(function () {
      pop.hidden = true;
    }, 3500);
  }

  function setLeader(value) {
    var lostLeadership = isLeader && !value;
    isLeader = !!value;
    document.body.classList.toggle("is-leader", isLeader);
    syncTurnControls(lostLeadership);
  }

  function setHost(value) {
    isHost = !!value;
    document.body.classList.toggle("is-host", isHost);
    syncTurnControls();
  }

  function syncTurnControls(lostLeadership) {
    var turnActive = state.phase !== "resolving" && state.phase !== "awaiting" &&
      state.phase !== "frozen" && state.phase !== "gameover";
    /* En phygital manda siempre el líder, aunque quien abrió la sala sea el host. */
    var maySpin = remote ? isLeader && turnActive : turnActive;
    var mayStop = remote ? isLeader && state.phase === "running" : state.phase === "running";
    if (els.spinBtn) els.spinBtn.disabled = !maySpin;
    /* Reinicio del reactor: en phygital solo lo ejecuta el host. */
    if (els.reset2) {
      els.reset2.disabled = remote && !isHost;
      els.reset2.title = els.reset2.disabled ? "Solo el host puede reiniciar el reactor" : "Reinicio de reactor";
    }
    if (els.hubBtn) els.hubBtn.disabled = !maySpin;
    if (els.reelStopBtn) els.reelStopBtn.disabled = !mayStop;
    if (els.wheel) els.wheel.classList.toggle("is-locked", !maySpin);
    if (els.reel) els.reel.classList.toggle("is-locked", !mayStop);
    /* Solo un cambio real de liderato aborta un giro local huérfano; el
       no líder debe seguir animando la rueda con el resto de la sala. */
    if (lostLeadership && remote && body.classList.contains("is-spinning")) {
      if (SHOTNOBYL.Perinola && SHOTNOBYL.Perinola.isRunning()) SHOTNOBYL.Perinola.stop();
      setSpinning(false);
    }
  }

  function showResult(o) {
    els.result.className = "result-card " + (o.ok ? "is-success" : "is-fail");
    els.stamp.textContent = o.stamp;
    els.kicker.textContent = o.kicker;
    els.title.textContent = o.title;
    els.desc.textContent = o.desc;
    els.rTime.textContent = o.time;
    els.rDelta.textContent = o.delta;
    if (o.img) {
      els.faceImg.src = o.img;
      els.faceImg.style.display = "";
    } else {
      els.faceImg.style.display = "none";
    }
    els.result.hidden = false;

    /* Medio segundo entre la detención de la rueda y el pop-up. */
    setTimeout(function () {
      fillPopup(o);
    }, 500);
    logTurn(o);
  }

  /* Registro de turnos anteriores: el más reciente aparece arriba. */
  var LOG_MAX = 12;

  function logTurn(o) {
    if (!els.logList) return;
    state.log.unshift({
      turn: state.turn,
      title: o.title,
      face: o.face || "",
      time: o.time || "",
      delta: o.deltaShort || o.delta,
      ok: !!o.ok,
      manual: !!o.manual
    });
    if (state.log.length > LOG_MAX) state.log.length = LOG_MAX;
    renderLog();
  }

  function renderLog() {
    if (!els.logList) return;
    if (els.logEmpty) els.logEmpty.hidden = state.log.length > 0;

    /* Quita solo los turnos previos; conserva el marcador de vacío. */
    var old = els.logList.querySelectorAll(".log-item");
    for (var j = 0; j < old.length; j++) old[j].parentNode.removeChild(old[j]);

    var frag = document.createDocumentFragment();
    for (var i = 0; i < state.log.length; i++) {
      var e = state.log[i];
      var li = document.createElement("li");
      li.className = "log-item " + (e.ok ? "is-win" : "is-fail") + (e.manual ? " is-manual" : "");

      var turn = document.createElement("span");
      turn.className = "log-item__turn";
      turn.textContent = util.pad(e.turn);

      var body = document.createElement("div");
      body.className = "log-item__body";
      var strong = document.createElement("strong");
      strong.textContent = e.title;
      var span = document.createElement("span");
      span.textContent = (e.face ? e.face + " · " : "") + e.time;
      body.appendChild(strong);
      body.appendChild(span);

      var delta = document.createElement("span");
      delta.className = "log-item__delta";
      delta.textContent = e.delta;

      li.appendChild(turn);
      li.appendChild(body);
      li.appendChild(delta);
      frag.appendChild(li);
    }

    els.logList.appendChild(frag);
  }

  function resetReadout(subText) {
    els.timeDisplay.textContent = "??";
    els.timeDisplay.classList.add("is-hidden");
    els.timeDisplay.classList.remove("is-critical");
    els.timeSub.textContent = subText;
    els.timeSub.className = "readout__sub";
    setTimerColor("#e8e337");
  }

  function stopTurn() {
    if (remote) {
      if (!isLeader) {
        if (els.reelStopBtn) els.reelStopBtn.disabled = true;
        return false;
      }
      stopSent = true;
      if (SHOTNOBYL.Phygital && SHOTNOBYL.Phygital.requestStop) SHOTNOBYL.Phygital.requestStop();
      return false;
    }
    if (state.phase !== "running") return false;
    if (!SHOTNOBYL.Perinola.stop()) {
      toast("El reloj atomico ya se esta deteniendo.", "danger");
      return false;
    }
    return true;
  }

  /* ---------- Carta de patrón de la ronda ---------- */

  function cardPath(n) {
    var c = CONFIG.cards;
    return c.dir + c.pattern.replace("%02d", util.pad(n));
  }

  function setCardState(st, label) {
    if (els.cardStage) els.cardStage.dataset.state = st;
    if (els.cardStatus) els.cardStatus.textContent = label;
  }

  function showCardBack() {
    if (!els.cardImg) return;
    els.cardImg.src = CONFIG.cards.back;
    els.cardImg.alt =
      "Reverso de la carta de patrón. Gira el reloj atómico para robar una carta.";
    if (els.cardNum) els.cardNum.textContent = "— / " + util.pad(CONFIG.cards.total);
    setCardState("idle", "ESPERANDO GIRO");
  }

  function shuffleDeck() {
    var ids = [];
    for (var i = 1; i <= CONFIG.cards.total; i++) ids.push(i);
    for (var j = ids.length - 1; j > 0; j--) {
      var k = util.randInt(0, j);
      var tmp = ids[j];
      ids[j] = ids[k];
      ids[k] = tmp;
    }
    return ids;
  }

  /* Roba una carta al azar: durante la sesión no se repite. */
  function dealCard() {
    if (!els.cardImg) return;
    if (!state.deck.length) {
      state.deck = shuffleDeck();
      state.cardsPlayed = 0;
    }

    var n = state.deck.pop();
    state.card = n;
    state.cardsPlayed++;
    els.cardImg.src = cardPath(n);
    els.cardImg.alt = "Carta de patrón " + n + " de " + CONFIG.cards.total + " del mazo.";
    if (els.cardNum) {
      els.cardNum.textContent = util.pad(state.cardsPlayed) + " / " + util.pad(CONFIG.cards.total);
    }
    setCardState("active", "CARTA ACTIVA");

    if (els.cardStage) {
      els.cardStage.classList.remove("is-dealing");
      void els.cardStage.offsetWidth; /* reinicia la animación de reparto */
      els.cardStage.classList.add("is-dealing");
    }

    /* Precarga la próxima carta para que el reparto sea instantáneo. */
    if (state.deck.length) {
      var next = new Image();
      next.src = cardPath(state.deck[state.deck.length - 1]);
    }
  }

  function preloadCards() {
    if (!els.cardImg) return;
    for (var i = 1; i <= CONFIG.cards.total; i++) {
      var img = new Image();
      img.src = cardPath(i);
    }
  }

  function startTurn() {
    if (remote) {
      if (!isLeader) {
        if (els.spinBtn) els.spinBtn.disabled = true;
        return false;
      }
      if (SHOTNOBYL.Phygital && SHOTNOBYL.Phygital.requestSpin) SHOTNOBYL.Phygital.requestSpin();
      return false;
    }
    if (state.phase === "gameover") {
      toast("El reactor esta bloqueado. Reinicia el sistema.", "danger");
      return false;
    }
    if (state.phase === "running" || state.phase === "resolving") return false;
    return beginSpin(null);
  }

  /* Arranca el reloj. En modo remoto los datos vienen del servidor. */
  function beginSpin(turn) {
    var cardId = turn && turn.cardId;
    if (!cardId) {
      dealCard();
      cardId = state.card;
    } else {
      state.card = cardId;
      if (els.cardImg) {
        els.cardImg.src = cardPath(cardId);
        els.cardImg.alt = "Carta de patron " + cardId + " de esta ronda.";
        if (els.cardNum) els.cardNum.textContent = util.pad(cardId) + " / " + util.pad(CONFIG.cards.total);
        setCardState("running", "CARTA EN JUEGO");
      }
      state.cardsPlayed = Math.max(state.cardsPlayed, 1);
    }
    lastTurn = turn || null;
    if (lastTurn) lastTurn.stopReason = lastTurn.stopReason || null;

    hideResult();
    resetReadout("TIEMPO OCULTO");
    setPhase("running");
    syncTurnControls();
    setStatus(els.statusP, "running", "GIRANDO");
    els.hub.textContent = "PARA";
    setSpinning(true);
    sfx.countdownPlayed = false;
    sfx.playRotation();
    announce("Reloj atomico girando. La duracion permanece oculta.");

    var opts = { onTick: onTick, onBrake: onBrake, onResolve: onResolve };
    if (remote && turn) {
      opts.duration = turn.duration;
      opts.faceIndex = turn.faceIndex;
    }
    SHOTNOBYL.Perinola.start(opts);
    return true;
  }

  function onTick(remaining, total, progress) {
    var red = remaining <= 5;
    setTimerColor(red ? "#ed4c3e" : "#e8e337");
    els.timeDisplay.classList.toggle("is-critical", red);

    if (remaining <= 4) sfx.playCountdown();
  }

  function onBrake(timedOut) {
    if (remote) {
      /* Solo el líder notifica al servidor; un agotamiento de tiempo se
         resuelve automáticamente como fallo. */
      if (isLeader && !stopSent && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.requestStop === "function") {
        SHOTNOBYL.Phygital.requestStop(timedOut ? "timeout" : "manual");
      }
    } else if (SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.turnStop === "function") {
      SHOTNOBYL.Phygital.turnStop();
    }
    setPhase("resolving");
    els.hub.textContent = "···";
    if (timedOut) {
      setStatus(els.statusP, "failure", "TIEMPO AGOTADO");
      announce("Tiempo agotado. El reloj atómico frena.");
    } else {
      setStatus(els.statusP, "idle", "DETENIDO");
      announce("El reloj atómico se detiene. Confirma si el patrón quedó armado.");
    }
  }

  var lastRes = null;
  function onResolve(res) {
    lastRes = res;
    sfx.stopRotation();
    sfx.stopCountdown();
    setSpinning(false);
    /* En remoto la pregunta de patron la hace onTurnStopped con los datos
       autoritativos del servidor, no con el reloj local. */
    if (remote) return;
    /* Carta 28: TODOS BEBEN siempre, sin confirmación del patrón. */
    if (state.card === CONFIG.cards.total) {
      resolveAllDrink(res);
      return;
    }
    if (res.type === "timeout") {
      resolveTimeout(res);
    } else {
      /* Parada manual: el grupo confirma si el patrón quedó armado. */
      askPattern(res);
    }
  }

  function askPattern(res) {
    if (remote && !isLeader) {
      setStatus(els.statusP, "idle", "ESPERANDO AL LIDER");
      setPhase("awaiting");
      if (els.hub) els.hub.textContent = "...";
      return;
    }
    pendingRes = res;

    els.timeDisplay.textContent = "??";
    els.timeDisplay.classList.add("is-hidden");
    els.timeDisplay.classList.remove("is-critical");
    els.timeSub.textContent = "CONFIRMACIÓN PENDIENTE";
    els.timeSub.className = "readout__sub";
    setTimerColor("#e8e337");
    if (els.hub) els.hub.textContent = "?";

    if (els.patternDlgCard) {
      els.patternDlgCard.src = cardPath(state.card);
      els.patternDlgCard.alt = "Carta de patrón " + state.card + " de esta ronda.";
    }
    if (remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.captureBoardImage === "function") {
      var boardImg = SHOTNOBYL.Phygital.captureBoardImage();
      var boardEl = document.getElementById("patternDlgBoard");
      if (boardEl) {
        if (boardImg) { boardEl.src = boardImg; boardEl.hidden = false; }
        else { boardEl.removeAttribute("src"); boardEl.hidden = true; }
      }
    } else {
      var boardElLocal = document.getElementById("patternDlgBoard");
      if (boardElLocal) { boardElLocal.removeAttribute("src"); boardElLocal.hidden = true; }
    }

    setStatus(els.statusP, "idle", "CONFIRMAR");
    setPhase("awaiting");
    openDialog(els.patternDlg);
  }

  function answerPattern(armed) {
    if (remote) {
      if (!isLeader) return;
      if (SHOTNOBYL.Phygital && SHOTNOBYL.Phygital.requestResolve) SHOTNOBYL.Phygital.requestResolve(armed ? "armed" : "failed");
      pendingRes = null;
      if (els.patternDlg && els.patternDlg.open) els.patternDlg.close();
      return;
    }
    if (!pendingRes) return;
    var res = pendingRes;
    pendingRes = null;
    if (els.patternDlg.open) els.patternDlg.close();
    if (armed) resolveSuccess(res);
    else resolvePatternFail(res);
  }

  /* Carta 28: sea cual sea la parada, la resolución es TODOS BEBEN. */
  function resolveAllDrink(res) {
    els.timeDisplay.textContent = (res.duration || res.elapsed || 0).toFixed(1);
    els.timeDisplay.classList.remove("is-hidden");
    els.timeDisplay.classList.add("is-critical");
    els.timeSub.textContent = "CARTA 28 · TODOS BEBEN";
    els.timeSub.className = "readout__sub is-critical";
    setTimerColor("#ed4c3e");
    els.hub.textContent = "X";

    showResult({
      ok: false,
      stamp: "CARTA 28",
      kicker: "CARTA 28 · RELOJ ATÓMICO DETENIDO",
      title: "TODOS BEBEN",
      desc: "La última carta del mazo no se negocia: todos beben un shot y el núcleo retrocede una casilla.",
      img: CONFIG.stopFace.img,
      face: CONFIG.stopFace.label,
      manual: true,
      time: "T = " + (res.duration || res.elapsed || 0).toFixed(1) + " S",
      delta: "NÚCLEO −1",
      deltaShort: "−1"
    });

    state.turns++;
    state.fails++;
    state.streak = 0;
    state.turn++;
    renderStats();
    sfx.play(SFX.fail);
    setStatus(els.statusP, "failure", "TODOS BEBEN");
    toast("Carta 28: todos beben. Núcleo −1", "danger");
    announce("Carta 28. Todos beben. Núcleo menos una casilla.");

    var out = remote ? true : SHOTNOBYL.Reactor.move(-1);
    if (!remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.reactorUpdate === "function") SHOTNOBYL.Phygital.reactorUpdate();
    if (!remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.turnResolve === "function") SHOTNOBYL.Phygital.turnResolve("failed");
    if (!out) setPhase("revealed");
  }

  function resolveTimeout(res) {
    var face = CONFIG.faces[res.faceIndex];

    els.timeDisplay.textContent = res.duration.toFixed(1);
    els.timeDisplay.classList.remove("is-hidden");
    els.timeDisplay.classList.add("is-critical");
    els.timeSub.textContent = "DURACIÓN OCULTA · " + res.duration.toFixed(1) + " S";
    els.timeSub.className = "readout__sub is-critical";
    setTimerColor("#ed4c3e");
    els.hub.textContent = "X";

    showResult({
      ok: false,
      stamp: "FALLO",
      kicker: "TIEMPO AGOTADO · ALARMA",
      title: face.label,
      desc: face.desc,
      img: face.img,
      face: face.label,
      time: "T = " + res.duration.toFixed(1) + " S",
      delta: "NÚCLEO −1",
      deltaShort: "−1"
    });

    state.turns++;
    state.fails++;
    state.streak = 0;
    state.turn++;
    renderStats();
    sfx.play(SFX.fail);
    announce("Fallo. " + face.label + ". Núcleo menos una casilla.");

    var out = remote ? true : SHOTNOBYL.Reactor.move(-1);
    if (!remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.reactorUpdate === "function") SHOTNOBYL.Phygital.reactorUpdate();
    if (!remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.turnResolve === "function") SHOTNOBYL.Phygital.turnResolve("failed");
    if (!out) setPhase("revealed");
  }

  function resolveSuccess(res) {
    els.timeDisplay.textContent = res.elapsed.toFixed(1);
    els.timeDisplay.classList.remove("is-hidden");
    els.timeDisplay.classList.remove("is-critical");
    els.timeSub.textContent = "PATRÓN ARMADO A TIEMPO";
    els.timeSub.className = "readout__sub is-success";
    setTimerColor("#81c163");
    els.hub.textContent = "OK";

    showResult({
      ok: true,
      stamp: "ÉXITO",
      kicker: "RELOJ ATÓMICO DETENIDO",
      title: "PATRÓN ARMADO · NADIE BEBE",
      desc: "El medidor avanza una casilla hacia el verde.",
      img: CONFIG.safeFace.img,
      face: CONFIG.safeFace.label,
      time: "T = " + res.elapsed.toFixed(1) + " S",
      delta: "NÚCLEO +1",
      deltaShort: "+1"
    });

    state.turns++;
    state.wins++;
    state.streak++;
    if (state.streak > state.maxStreak) state.maxStreak = state.streak;
    if (state.streak > state.record) {
      state.record = state.streak;
      util.storeSet(CONFIG.storage.record, String(state.record));
    }
    state.turn++;
    renderStats();
    sfx.play(SFX.success);
    announce("Éxito. Núcleo más una casilla.");

    var out = remote ? true : SHOTNOBYL.Reactor.move(1);
    if (!remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.reactorUpdate === "function") SHOTNOBYL.Phygital.reactorUpdate();
    if (!remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.turnResolve === "function") SHOTNOBYL.Phygital.turnResolve("armed");
    if (!out) setPhase("revealed");
  }

  function resolvePatternFail(res) {
    els.timeDisplay.textContent = res.elapsed.toFixed(1);
    els.timeDisplay.classList.remove("is-hidden");
    els.timeDisplay.classList.add("is-critical");
    els.timeSub.textContent = "PATRÓN FALLIDO · " + res.elapsed.toFixed(1) + " S";
    els.timeSub.className = "readout__sub is-critical";
    setTimerColor("#ed4c3e");
    els.hub.textContent = "X";

    showResult({
      ok: false,
      stamp: "FALLO",
      kicker: "PATRÓN INCOMPLETO · RELOJ ATÓMICO DETENIDO",
      title: "TODOS BEBEN",
      desc: "El patrón no quedó bien armado. Todos beben un shot y el núcleo retrocede una casilla.",
      img: CONFIG.stopFace.img,
      face: CONFIG.stopFace.label,
      manual: true,
      time: "T = " + res.elapsed.toFixed(1) + " S",
      delta: "NÚCLEO −1",
      deltaShort: "−1"
    });

    state.turns++;
    state.fails++;
    state.streak = 0;
    state.turn++;
    renderStats();
    sfx.play(SFX.fail);
    setStatus(els.statusP, "failure", "PATRÓN FALLIDO");
    toast("Patrón fallido: todos beben. Núcleo −1", "danger");
    announce("Patrón no armado. Todos beben. Núcleo menos una casilla.");

    var out = remote ? true : SHOTNOBYL.Reactor.move(-1);
    if (!remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.reactorUpdate === "function") SHOTNOBYL.Phygital.reactorUpdate();
    if (!remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.turnResolve === "function") SHOTNOBYL.Phygital.turnResolve("failed");
    if (!out) setPhase("revealed");
  }

  function endGame(win) {
    setPhase("gameover");
    setStatus(els.statusP, win ? "success" : "critical", win ? "MISIÓN CUMPLIDA" : "REACTOR FUNDIDO");
    els.hub.textContent = win ? "OK" : "X";

    body.classList.remove("is-shaking", "is-flashing");
    void body.offsetWidth;
    body.classList.add("is-shaking", "is-flashing");
    setTimeout(function () {
      body.classList.remove("is-shaking", "is-flashing");
    }, 750);

    if (win) {
      sfx.playEnd(SFX.win);
      els.winTurns.textContent = String(state.turns);
      els.winWins.textContent = String(state.wins);
      els.winStreak.textContent = String(state.maxStreak);
      setTimeout(function () {
        openDialog(els.winDlg);
      }, 520);
    } else {
      sfx.playEnd(SFX.lose);
      els.loseTurns.textContent = String(state.turns);
      els.loseFails.textContent = String(state.fails);
      els.loseStreak.textContent = String(state.maxStreak);
      setTimeout(function () {
        openDialog(els.loseDlg);
      }, 560);
    }
  }

  function resetGame(skipRemote) {
    if (remote && !skipRemote) {
      if (SHOTNOBYL.Phygital && SHOTNOBYL.Phygital.requestReset) SHOTNOBYL.Phygital.requestReset();
      return;
    }
    SHOTNOBYL.Perinola.reset();
    SHOTNOBYL.Reactor.reset();
    if (!remote && SHOTNOBYL.Phygital && typeof SHOTNOBYL.Phygital.reactorUpdate === "function") SHOTNOBYL.Phygital.reactorUpdate();

    pendingRes = null;
    if (els.patternDlg && els.patternDlg.open) els.patternDlg.close();

    state.turn = 1;
    state.wins = 0;
    state.fails = 0;
    state.streak = 0;
    state.maxStreak = 0;
    state.turns = 0;
    state.cardsPlayed = 0;
    /* Nueva sesión: el mazo vuelve a barajar y a repartir sin repetir. */
    state.deck = [];
    state.card = 0;
    state.log = [];

    sfx.stopEnd();
    sfx.play(SFX.success);

    hideResult();
    resetReadout("CLASIFICADO");
    showCardBack();
    els.hub.textContent = "GIRA";
    setStatus(els.statusP, "idle", "EN ESPERA");
    clearTimeout(popTimer);
    if (els.resultPop) els.resultPop.hidden = true;
    renderStats();
    renderLog();
    setPhase("idle");
    announce("Sistema reiniciado.");
    toast("Sistema reiniciado", "success");
  }

  function openDialog(dlg) {
    if (dlg && !dlg.open) dlg.showModal();
  }

  function bind() {
    var swipe = { on: false, x: 0, y: 0 };
    var wheel = document.querySelector(".wheel");
    if (wheel) {
      wheel.addEventListener("pointerdown", function (e) {
        /* Si el pulso empieza en el icono central, se gestiona como clic. */
        if (e.target && e.target.closest && e.target.closest(".wheel-hub")) {
          swipe.on = false;
          return;
        }
        swipe.on = true;
        swipe.x = e.clientX;
        swipe.y = e.clientY;
      });
      wheel.addEventListener("pointermove", function (e) {
        if (!swipe.on) return;
        var dx = e.clientX - swipe.x;
        var dy = e.clientY - swipe.y;
        if (Math.sqrt(dx * dx + dy * dy) >= 46) {
          swipe.on = false;
          startTurn();
        }
      });
      ["pointerup", "pointercancel", "pointerleave"].forEach(function (evt) {
        wheel.addEventListener(evt, function () {
          swipe.on = false;
        });
      });
      wheel.addEventListener("dragstart", function (e) {
        e.preventDefault();
      });
    }

    if (els.hubBtn) {
      els.hubBtn.addEventListener("click", function () {
        if (state.phase === "running") stopTurn();
        else if (state.phase !== "resolving" && state.phase !== "awaiting" && state.phase !== "gameover") startTurn();
      });
    }

    /* Botón "PARA" del carrete lineal (visible solo durante el giro). */
    if (els.reelStopBtn) {
      els.reelStopBtn.addEventListener("click", function () {
        if (state.phase === "running") stopTurn();
      });
    }

    /* Confirmación del grupo tras una parada manual: verde o rojo. */
    if (els.patternYes && els.patternNo && els.patternDlg) {
      els.patternYes.addEventListener("click", function () { answerPattern(true); });
      els.patternNo.addEventListener("click", function () { answerPattern(false); });
      /* La respuesta es obligatoria: sin Esc ni clic fuera. */
      els.patternDlg.addEventListener("cancel", function (e) { e.preventDefault(); });
      /* Si se cierra por otro motivo (p. ej. la flecha atrás del navegador),
         se reabre para que la partida no quede bloqueada. */
      els.patternDlg.addEventListener("close", function () {
        if (pendingRes && (!remote || isLeader)) {
          setTimeout(function () {
            if (!els.patternDlg.open) openDialog(els.patternDlg);
          }, 50);
        }
      });
    }

    els.reset2.addEventListener("click", function () { resetGame(); });

    els.rules.addEventListener("click", function () {
      openDialog(els.rulesDlg);
    });

    document.addEventListener("click", function (e) {
      if (!e.target || !e.target.closest) return;
      var closer = e.target.closest("[data-close]");
      if (closer) {
        var dlg = el(closer.dataset.close);
        if (dlg) dlg.close();
        sfx.stopEnd();
        return;
      }
      var replayer = e.target.closest("[data-reset-and-close]");
      if (replayer) {
        var open = replayer.closest("dialog");
        if (open) open.close();
        resetGame();
      }
    });

    Array.prototype.forEach.call(document.querySelectorAll("dialog"), function (d) {
      d.addEventListener("click", function (e) {
        /* El diálogo del patrón exige respuesta: no se cierra con clic fuera. */
        if (d.id === "patternDialog") return;
        if (e.target === d) d.close();
      });
    });

    document.addEventListener("keydown", function (e) {
      if (e.repeat || e.code !== "Enter") return;
      if (state.phase !== "running") return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      stopTurn();
    });
  }

  function init() {
    state.record = parseInt(util.storeGet(CONFIG.storage.record) || "0", 10) || 0;

    SHOTNOBYL.Reactor.init({
      onWin: function () {
        endGame(true);
      },
      onLose: function () {
        endGame(false);
      }
    });
    SHOTNOBYL.Perinola.build();

    renderStats();
    setPhase("idle");
    showCardBack();
    preloadCards();
    bind();

    setTimeout(function () {
      if (els.boot) els.boot.classList.add("is-done");
    }, 1250);
  }

  /* ---------------------- API del modo phygital ---------------------- */

  function setRemote(value) {
    remote = !!value;
    document.body.classList.toggle("is-remote", remote);
    syncTurnControls();
  }

  function showOutcome(outcome) {
    if (!outcome) return;
    var faceIndex = outcome.faceIndex != null ? outcome.faceIndex : 0;
    var face = CONFIG.faces[faceIndex] || CONFIG.stopFace;
    var elapsed = outcome.elapsed || outcome.duration || 0;
    var text = "T = " + Number(elapsed).toFixed(1) + " S";

    if (outcome.result === "armed") {
      showResult({
        ok: true, stamp: "ÉXITO", kicker: "RELOJ ATÓMICO DETENIDO",
        title: "PATRÓN ARMADO · NADIE BEBE",
        desc: "El medidor avanza una casilla hacia el verde.",
        img: CONFIG.safeFace.img, face: CONFIG.safeFace.label,
        time: text, delta: "NÚCLEO +1", deltaShort: "+1"
      });
      state.wins++;
      state.streak++;
      if (state.streak > state.maxStreak) state.maxStreak = state.streak;
      sfx.play(SFX.success);
    } else if (outcome.allDrink) {
      showResult({
        ok: false, stamp: "CARTA 28", kicker: "CARTA 28 · TODOS BEBEN",
        title: "TODOS BEBEN",
        desc: "La última carta del mazo no se negocia: todos beben un shot y el núcleo retrocede una casilla.",
        img: CONFIG.stopFace.img, face: CONFIG.stopFace.label,
        time: text, delta: "NÚCLEO −1", deltaShort: "−1"
      });
      state.fails++;
      state.streak = 0;
      sfx.play(SFX.fail);
    } else {
      showResult({
        ok: false, stamp: outcome.timeout ? "FALLO" : "FALLO",
        kicker: outcome.timeout ? "TIEMPO AGOTADO · ALARMA" : "PATRÓN INCOMPLETO · RELOJ ATÓMICO DETENIDO",
        title: outcome.timeout ? face.label : "TODOS BEBEN",
        desc: outcome.timeout ? face.desc : "El patrón no quedó bien armado. Todos beben un shot y el núcleo retrocede una casilla.",
        img: outcome.timeout ? face.img : CONFIG.stopFace.img,
        face: outcome.timeout ? face.label : CONFIG.stopFace.label,
        time: text, delta: "NÚCLEO −1", deltaShort: "−1"
      });
      state.fails++;
      state.streak = 0;
      sfx.play(SFX.fail);
    }

    state.turns++;
    state.turn++;
    els.timeDisplay.textContent = String(elapsed.toFixed(1));
    els.timeDisplay.classList.remove("is-hidden");
    els.timeSub.textContent = text;
    renderStats();
    if (SHOTNOBYL.Reactor && typeof SHOTNOBYL.Reactor.setLevel === "function") {
      SHOTNOBYL.Reactor.setLevel(outcome.reactorLevel, true);
    }
    if (outcome.win) endGame(true);
    else if (outcome.lose) endGame(false);
    else setPhase("revealed");
  }

  function onTurnStarted(turn) {
    if (!turn) return;
    lastTurn = null;
    stopSent = false;
    setPhase("running");
    beginSpin(turn);
  }

  function onTurnStopped(info) {
    if (!info || !info.turn) return;
    var turn = info.turn;
    var timedOut = info.reason === "timeout" || turn.stopReason === "timeout";
    lastTurn = turn;
    if (!lastTurn.stopReason) lastTurn.stopReason = info.reason || "manual";

    /* No saltar al resultado: todos deben ver la misma frenada de la rueda. */
    if (SHOTNOBYL.Perinola && SHOTNOBYL.Perinola.isRunning()) SHOTNOBYL.Perinola.brakeAt(turn.elapsed);
    sfx.stopRotation();
    sfx.stopCountdown();
    setSpinning(false);

    setPhase("resolving");
    els.hub.textContent = "···";
    syncTurnControls();
    if (pendingRes) {
      if (els.patternDlg && els.patternDlg.open) els.patternDlg.close();
      pendingRes = null;
    }

    if (timedOut) {
      setStatus(els.statusP, "failure", "TIEMPO AGOTADO");
      announce("Tiempo agotado. El reloj atómico frena.");
      setPhase("awaiting");
      return;
    }
    setStatus(els.statusP, "idle", "DETENIDO");
    announce("El reloj atómico se detiene. Confirma si el patrón quedó armado.");
    var res = {
      type: "success",
      faceIndex: turn.faceIndex,
      duration: turn.duration,
      elapsed: turn.elapsed || 0
    };
    if (!remote && isLeader) {
      askPattern(res);
    } else if (remote && isLeader) {
      /* Reporte visual para el líder: muestra la carta y la mesa de armado. */
      setPhase("awaiting");
      askPattern(res);
    } else {
      setStatus(els.statusP, "idle", "ESPERANDO AL LIDER");
      setPhase("awaiting");
    }
  }

  var shownOutcomeKey = "";
  function onTurnResolved(payload) {
    var outcome = payload && (payload.outcome || payload.turn && payload.turn.outcome);
    if (!outcome) return;
    var key = (payload.turn && payload.turn.number ? payload.turn.number : "") + ":" + outcome.result + ":" + outcome.reactorLevel;
    if (key === shownOutcomeKey) return;
    shownOutcomeKey = key;
    sfx.stopRotation();
    sfx.stopCountdown();
    setSpinning(false);
    pendingRes = null;
    if (els.patternDlg && els.patternDlg.open) els.patternDlg.close();
    showOutcome(outcome);
    /* El mismo botón central vuelve a quedar listo para el siguiente giro. */
    if (els.hub && remote) els.hub.textContent = "GIRA";
    syncTurnControls();
  }

  function syncRoom(snap) {
    if (!snap) return;
    setLeader(!!snap.isLeader);
    if (snap.reactor && SHOTNOBYL.Reactor && typeof SHOTNOBYL.Reactor.setLevel === "function") {
      SHOTNOBYL.Reactor.setLevel(snap.reactor.level, true);
    }
    if (snap.phase === "building" && snap.turn && snap.turn.cardId && !SHOTNOBYL.Perinola.isRunning()) {
      if (!lastTurn || lastTurn.number !== snap.turn.number) onTurnStarted(snap.turn);
    } else if (snap.phase === "resolved" && snap.turn && snap.turn.outcome) {
      var key = snap.turn.number + ":" + snap.turn.outcome.result + ":" + snap.turn.outcome.reactorLevel;
      if (key !== shownOutcomeKey) onTurnResolved({ outcome: snap.turn.outcome, turn: snap.turn });
    } else if (snap.phase === "lobby") {
      SHOTNOBYL.Perinola.reset();
      setPhase("idle");
      shownOutcomeKey = "";
    }
    /* No abortar aquí el giro que acabamos de arrancar para un no líder. */
    if (!(snap.phase === "building" && SHOTNOBYL.Perinola.isRunning())) syncTurnControls();
  }

  function resetLocal() {
    shownOutcomeKey = "";
    lastTurn = null;
    pendingRes = null;
    resetGame(true);
  }
  var supabaseClient = null;
  try {
    if (global.supabase && CONFIG.supabase && CONFIG.supabase.url && CONFIG.supabase.anonKey) {
      supabaseClient = global.supabase.createClient(CONFIG.supabase.url, CONFIG.supabase.anonKey);
    }
  } catch (e) {
    supabaseClient = null;
  }

  function wireActivation() {
    var btn = els.activationBtn;
    var input = els.activationCode;
    var errEl = els.activationError;
    if (!btn || !input) return;

    function showError(msg) {
      if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
    }
    function clearError() {
      if (errEl) { errEl.hidden = true; errEl.textContent = ""; }
    }
    function setBtn(text, disabled) {
      btn.disabled = !!disabled;
      btn.textContent = text;
    }

    function activate() {
      var code = (input.value || "").trim().toUpperCase();
      if (!code) { showError("Ingresa un código."); return; }
      clearError();
      setBtn("VERIFICANDO...", true);

      if (!supabaseClient) {
        showError("Supabase no configurado. Revisa config.js.");
        setBtn("ACTIVAR", false);
        return;
      }

      supabaseClient
        .from("codigos_juego")
        .select("*")
        .eq("codigo", code)
        .then(function (res) {
          if (res.error) {
            var detail = res.error.message || res.error.code || JSON.stringify(res.error);
            showError("Error de Supabase: " + detail);
            setBtn("ACTIVAR", false);
            return;
          }
          var rows = res.data || [];
          if (rows.length === 0) {
            showError("Código no encontrado. Verifica que el código esté en la tabla codigos_juego.");
            setBtn("ACTIVAR", false);
            return;
          }
          var data = rows[0];
          if (data.activaciones_actuales >= data.limite_dispositivos) {
            showError("Límite de dispositivos alcanzado.");
            setBtn("ACTIVAR", false);
            return;
          }
          supabaseClient
            .from("codigos_juego")
            .update({ activaciones_actuales: data.activaciones_actuales + 1 })
            .eq("codigo", code)
            .then(function (upd) {
              if (upd.error) {
                showError("Error al activar. Intenta de nuevo.");
                setBtn("ACTIVAR", false);
                return;
              }
              try { localStorage.setItem("shotnobyl_activado", "true"); } catch (e) {}
              if (els.activationWall) els.activationWall.hidden = true;
              init();
            });
        })
        .catch(function (err) {
          showError("Error de conexión. Verifica tu red.");
          setBtn("ACTIVAR", false);
        });
    }

    btn.addEventListener("click", activate);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.code === "Enter") {
        e.preventDefault();
        activate();
      }
    });
  }

  function checkActivation() {
    /* Desactivado temporalmente para pruebas phygital. */
    if (els.activationWall) els.activationWall.hidden = true;
    init();
  }

  if (!global.SHOTNOBYL) global.SHOTNOBYL = {};
  global.SHOTNOBYL.App = {
    startTurn: startTurn,
    stopTurn: stopTurn,
    setRemote: setRemote,
    setLeader: setLeader,
    setHost: setHost,
    requestSpin: function () { startTurn(); },
    requestStop: function () { stopTurn(); },
    requestResolve: function (result) {
      if (remote && isLeader && SHOTNOBYL.Phygital && SHOTNOBYL.Phygital.requestResolve) {
        SHOTNOBYL.Phygital.requestResolve(result);
        return;
      }
      var r = lastRes || { elapsed: 0, duration: 0, type: "manual" };
      if (result === "armed") resolveSuccess(r);
      else resolvePatternFail(r);
    },
    onTurnStarted: onTurnStarted,
    onTurnStopped: onTurnStopped,
    onTurnResolved: onTurnResolved,
    syncRoom: syncRoom,
    resetLocal: resetLocal,
    resolve: function (result) {
      var r = lastRes || { elapsed: 0, duration: 0, type: "manual" };
      if (result === "armed") resolveSuccess(r);
      else resolvePatternFail(r);
    }
  };

  checkActivation();
})(window);
