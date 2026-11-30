(function (global) {
  "use strict";

  var SHOTNOBYL = global.SHOTNOBYL;
  var CONFIG = SHOTNOBYL.CONFIG;
  var util = SHOTNOBYL.util;

  var level = CONFIG.start;
  var cells = [];
  var hooks = {};
  var els = {};

  function statusFor(lv) {
    if (lv === CONFIG.lose) return { code: "critical", text: "FUSIÓN" };
    if (lv <= 2) return { code: "critical", text: "CRÍTICO" };
    if (lv === 3) return { code: "failure", text: "ALARMA" };
    if (lv <= 5) return { code: "stable", text: "ESTABLE" };
    if (lv < CONFIG.win) return { code: "success", text: "ÓPTIMO" };
    return { code: "success", text: "VICTORIA" };
  }

  function renderCells() {
    var wrap = util.qs(".track__cells");
    wrap.textContent = "";
    cells = CONFIG.levels.map(function (lv, i) {
      var cell = document.createElement("div");
      cell.className = "track__cell";
      cell.style.setProperty("--cell-color", lv.color);
      cell.appendChild(Object.assign(document.createElement("span"), { className: "track__cell-num", textContent: util.pad(i) }));
      cell.appendChild(Object.assign(document.createElement("span"), { className: "track__cell-bar" }));
      cell.appendChild(Object.assign(document.createElement("span"), { className: "track__cell-name", textContent: lv.zone }));
      wrap.appendChild(cell);
      return cell;
    });
  }

  function positionSpot() {
    if (!cells.length) return;
    var cell = cells[level];
    var dir = getComputedStyle(util.qs(".track__cells")).flexDirection;
    if (dir.indexOf("row") === 0) {
      els.spot.style.top = "0px";
      els.spot.style.left = cell.offsetLeft + cell.offsetWidth / 2 + "px";
    } else {
      els.spot.style.left = "50%";
      els.spot.style.top = cell.offsetTop + cell.offsetHeight / 2 + "px";
    }
  }

  function update() {
    var lv = CONFIG.levels[level];
    cells.forEach(function (cell, i) {
      cell.classList.toggle("is-active", i === level);
    });
    els.orb.dataset.level = String(level);
    els.orb.style.setProperty("--core-color", lv.color);
    els.orb.style.setProperty("--core-glow", lv.color + "55");
    els.coreDisplay.style.setProperty("--core-color", lv.color);
    els.coreDisplay.style.setProperty("--core-glow", lv.color + "55");
    els.temp.textContent = String(lv.temp);
    els.rad.textContent = lv.rad.toFixed(1);
    els.tempBar.style.width = lv.tempPct + "%";
    els.radBar.style.width = lv.radPct + "%";
    els.levelName.textContent = lv.zone;
    if (els.short) els.short.textContent = lv.short;
    els.spotText.textContent = util.pad(level);
    var ticks = els.ticks.children;
    for (var i = 0; i < ticks.length; i++) {
      ticks[i].classList.toggle("is-on", i <= level);
    }
    var st = statusFor(level);
    els.reactorStatus.dataset.status = st.code;
    util.qs("span", els.reactorStatus).textContent = st.text;
    els.track.setAttribute("aria-valuenow", String(level));
    els.track.setAttribute("aria-valuetext", lv.zone);
    positionSpot();
  }

  function move(delta) {
    level = util.clamp(level + delta, CONFIG.lose, CONFIG.win);
    update();
    if (level === CONFIG.lose) {
      if (hooks.onLose) hooks.onLose();
      return "lose";
    }
    if (level === CONFIG.win) {
      if (hooks.onWin) hooks.onWin();
      return "win";
    }
    return null;
  }

  function reset() {
    level = CONFIG.start;
    update();
  }

  // Sincroniza el medidor con el valor autoritativo del servidor.
  function setLevel(next, silent) {
    level = util.clamp(Number(next) || 0, CONFIG.lose, CONFIG.win);
    update();
    if (!silent) {
      if (level === CONFIG.win && hooks.onWin) hooks.onWin();
      if (level === CONFIG.lose && hooks.onLose) hooks.onLose();
    }
    return level;
  }

  function init(options) {
    hooks = options || {};
    els = {
      track: util.el("reactorTrack"),
      spot: util.el("trackSpot"),
      spotText: util.qs(".track__spot-text"),
      orb: util.el("coreOrb"),
      coreDisplay: util.qs(".core-display"),
      temp: util.el("tempValue"),
      rad: util.el("radValue"),
      tempBar: util.el("tempBar"),
      radBar: util.el("radBar"),
      levelName: util.el("levelName"),
      short: util.el("stateShort"),
      ticks: util.qs(".stat__ticks"),
      reactorStatus: util.el("reactorStatus")
    };
    renderCells();
    update();
    global.addEventListener("resize", positionSpot);
    global.addEventListener("load", positionSpot);
    if (global.ResizeObserver) {
      new ResizeObserver(positionSpot).observe(els.track);
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(positionSpot);
    }
  }

  SHOTNOBYL.Reactor = {
    init: init,
    move: move,
    reset: reset,
    setLevel: setLevel,
    getLevel: function () {
      return level;
    },
    getState: function () {
      var lv = CONFIG.levels[level];
      return {
        level: level,
        color: lv.color,
        zone: lv.zone,
        short: lv.short,
        temp: lv.temp,
        rad: lv.rad,
        tempPct: lv.tempPct,
        radPct: lv.radPct
      };
    }
  };
})(window);
