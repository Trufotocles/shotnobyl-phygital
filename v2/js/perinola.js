(function (global) {
  "use strict";

  var SHOTNOBYL = global.SHOTNOBYL;
  var CONFIG = SHOTNOBYL.CONFIG;
  var util = SHOTNOBYL.util;

  var SVG_NS = "http://www.w3.org/2000/svg";
  var XLINK_NS = "http://www.w3.org/1999/xlink";
  var CX = 200;
  var CY = 200;
  var R = 196;
  var MAX_SPEED = 2600;
  var ACCEL_MS = 450;
  var ITEM_W = 56;          /* ancho de cada cara en el carrete lineal */
  var WINDOW_W = 168;       /* ventana visible del carrete (3 caras) */
  var CYCLES = 3;           /* repeticiones de la secuencia de caras */

  var hooks = {};
  var rotator = null;
  var ring = null;
  var reelStrip = null;
  var reelTimerFill = null;
  var running = false;
  var raf = 0;
  var timer = 0;
  var phase = "idle";
  var phaseAt = 0;
  var lastFrame = 0;
  var angle = 0;
  var speed = 0;
  var brake = null;
  var pendingStop = false;
  var timedOut = false;
  var duration = 0;
  var faceIndex = 0;
  var startAt = 0;
  var stopAt = 0;
  var wedgeEls = [];
  var reelItems = [];

  function pt(r, deg) {
    var rad = (deg * Math.PI) / 180;
    return [(CX + r * Math.sin(rad)).toFixed(1), (CY - r * Math.cos(rad)).toFixed(1)];
  }

  function svg(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs).forEach(function (k) {
      node.setAttribute(k, attrs[k]);
    });
    return node;
  }

  function setAngle(a) {
    var w = ((a % 360) + 360) % 360;
    rotator.setAttribute("transform", "rotate(" + w.toFixed(2) + " 200 200)");
  }

  function clearLanded() {
    wedgeEls.forEach(function (w) {
      w.classList.remove("is-landed");
    });
    reelItems.forEach(function (item) {
      item.classList.remove("is-landed");
    });
  }

  function setRing(progress) {
    ring.style.strokeDashoffset = String(progress * 100);
    if (reelTimerFill) reelTimerFill.style.width = String(progress * 100) + "%";
  }

  /* Solo tres porciones llevan fondo de color: NADIE (verde), ELIGE (amarillo)
     e IZQ + DER (morado). Las demás quedan en negro. */
  var FILLED = { NADIE: 1, ELIGE: 1, "IZQ + DER": 1 };

  /* Centra la cara F (0..5) en la ventana del carrete lineal. */
  function centerReel(F) {
    var index = F + CONFIG.faces.length; /* ocurrencia intermedia */
    var offset = (index * ITEM_W + ITEM_W / 2 - WINDOW_W / 2);
    if (reelStrip) reelStrip.style.transform = "translateX(" + (-offset) + "px)";
  }

  function buildReel() {
    reelStrip = util.el("reelStrip");
    reelStrip.textContent = "";
    reelItems = [];

    for (var c = 0; c < CYCLES; c++) {
      CONFIG.faces.forEach(function (face) {
        var item = document.createElement("div");
        item.className = "reel__item";
        item.setAttribute("data-face", face.short);
        item.style.setProperty("--face-color", face.color);

        var img = document.createElement("img");
        img.src = face.img;
        img.alt = "Cara del reloj atómico: " + face.label;

        var span = document.createElement("span");
        span.textContent = face.short;

        item.appendChild(img);
        item.appendChild(span);
        reelStrip.appendChild(item);
        reelItems.push(item);
      });
    }

    centerReel(0);
  }

  function build() {
    rotator = util.el("wheelRotator");
    ring = util.el("timerRing");
    reelTimerFill = util.el("reelTimerFill");
    rotator.textContent = "";
    wedgeEls = [];
    CONFIG.faces.forEach(function (face, i) {
      var a0 = i * 60;
      var mid = a0 + 30;
      /* El sector se dibuja en coordenadas locales: el grupo ya rota "mid"
         grados, así el fondo queda justo detrás de su imagen (sin desfase). */
      var p0 = pt(R, -30);
      var p1 = pt(R, 30);
      var wedge = svg("g", { transform: "rotate(" + mid + " 200 200)", "class": "wedge" });
      wedgeEls.push(wedge);

      wedge.appendChild(
        svg("path", {
          d: "M200 200 L" + p0[0] + " " + p0[1] + " A" + R + " " + R + " 0 0 1 " + p1[0] + " " + p1[1] + " Z",
          fill: FILLED[face.short] ? face.color : "#000000",
          "fill-opacity": "0.17",
          stroke: "#0b0a0d",
          "stroke-width": "3"
        })
      );
      wedge.appendChild(
        svg("path", {
          d: "M" + p0[0] + " " + p0[1] + " A" + R + " " + R + " 0 0 1 " + p1[0] + " " + p1[1],
          fill: "none",
          stroke: face.color,
          "stroke-opacity": "0.5",
          "stroke-width": "2",
          "stroke-dasharray": "7 6"
        })
      );
      /* Placa opaca: los fondos de color de la porción no tiñen la imagen.
         Reposicionada hacia el borde para que las caras no queden pegadas al centro. */
      wedge.appendChild(svg("rect", { x: 165, y: 41, width: 70, height: 70, fill: "#0b0a0d", "fill-opacity": "1" }));

      var img = svg("image", { x: 168, y: 44, width: 64, height: 64, href: face.img });
      img.setAttributeNS(XLINK_NS, "xlink:href", face.img);

      wedge.appendChild(img);
      wedge.appendChild(
        svg("rect", { x: 168, y: 44, width: 64, height: 64, fill: "none", stroke: face.color, "stroke-width": "2" })
      );

      var label = svg("text", {
        x: 200,
        y: 27,
        "text-anchor": "middle",
        "font-family": "Barlow Condensed, Arial Narrow, sans-serif",
        "font-size": "17",
        "font-weight": "700",
        "letter-spacing": "1.5",
        fill: face.color,
        stroke: "#0b0a0d",
        "stroke-width": "3",
        "paint-order": "stroke"
      });
      label.textContent = face.short;
      wedge.appendChild(label);

      rotator.appendChild(wedge);
    });
    setAngle(0);
    setRing(0);
    buildReel();
  }

  function beginBrake(isTimeout) {
    if (phase === "brake") return;
    if (isTimeout) timedOut = true;
    phase = "brake";
    pendingStop = false;
    var v = Math.max(900, speed);
    var mid = faceIndex * 60 + 30;
    var need = (((-mid - angle) % 360) + 360) % 360;
    var turns = Math.max(4, Math.ceil((v * 0.7) / 360));
    var dist = turns * 360 + need;
    brake = {
      from: angle,
      to: angle + dist,
      v: v,
      total: (2 * dist) / v,
      at: performance.now()
    };
    if (hooks.onBrake) hooks.onBrake(!!isTimeout);
  }

  function finish() {
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(timer);
    timer = 0;
    running = false;
    phase = "idle";
    var elapsed = timedOut ? duration : stopAt;
    setRing(timedOut ? 1 : Math.min(1, elapsed / duration));
    clearLanded();
    if (wedgeEls[faceIndex]) wedgeEls[faceIndex].classList.add("is-landed");
    if (reelStrip) reelStrip.classList.remove("is-spinning");
    centerReel(faceIndex);
    var landed = reelItems[faceIndex + CONFIG.faces.length];
    if (landed) landed.classList.add("is-landed");
    if (hooks.onResolve) {
      hooks.onResolve({
        type: timedOut ? "timeout" : "success",
        faceIndex: faceIndex,
        duration: duration,
        elapsed: elapsed
      });
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;

    if (phase === "accel" || phase === "cruise") {
      if (phase === "accel") {
        var k = Math.min(1, (now - phaseAt) / ACCEL_MS);
        speed = MAX_SPEED * k;
        if (k >= 1) phase = "cruise";
      } else {
        speed = MAX_SPEED + 150 * Math.sin((now - phaseAt) / 230);
        if (pendingStop) beginBrake(false);
      }
      if (phase !== "brake") angle += speed * dt;
    } else if (phase === "brake") {
      var bt = (now - brake.at) / 1000;
      if (bt >= brake.total) {
        angle = brake.to;
        setAngle(angle);
        finish();
        return;
      }
      angle = brake.from + brake.v * bt - (brake.v * bt * bt) / (2 * brake.total);
    }

    setAngle(angle);

    var elapsed = (now - startAt) / 1000;
    setRing(Math.min(1, elapsed / duration));
    if (hooks.onTick) {
      hooks.onTick(Math.max(0, duration - elapsed), duration, Math.min(1, elapsed / duration));
    }
  }

  function start(options) {
    if (running) return false;
    hooks = options || {};
    /* Si el servidor manda duración y cara (modo phygital), todos los equipos
       giran exactamente el mismo reloj. Si no, se mantiene el modo local. */
    duration = options && options.duration
      ? Number(options.duration)
      : util.randInt(CONFIG.duration.min, CONFIG.duration.max);
    faceIndex = options && options.faceIndex != null
      ? util.clamp(Number(options.faceIndex), 0, CONFIG.faces.length - 1)
      : util.randInt(0, CONFIG.faces.length - 1);
    angle = 0;
    speed = 0;
    phase = "accel";
    phaseAt = performance.now();
    lastFrame = phaseAt;
    startAt = phaseAt;
    stopAt = 0;
    timedOut = false;
    pendingStop = false;
    brake = null;
    running = true;
    clearLanded();
    setAngle(0);
    setRing(0);
    ring.style.stroke = "#e8e337";
    if (reelStrip) reelStrip.classList.add("is-spinning");
    raf = requestAnimationFrame(frame);
    timer = setTimeout(function () {
      if (running && phase !== "brake") beginBrake(true);
    }, duration * 1000);
    return true;
  }

  function stop() {
    if (!running || phase === "brake") return false;
    stopAt = Math.max(0, (performance.now() - startAt) / 1000);
    clearTimeout(timer);
    timer = 0;
    if (phase === "accel") {
      pendingStop = true;
    } else {
      beginBrake(false);
    }
    return true;
  }

  /* Inicia la misma frenada visual con el tiempo autoritativo del servidor.
     Así todos los jugadores ven girar la rueda durante el mismo instante. */
  function brakeAt(elapsed) {
    if (!running || phase === "brake") return false;
    stopAt = typeof elapsed === "number" ? Math.max(0, elapsed) : Math.max(0, (performance.now() - startAt) / 1000);
    clearTimeout(timer);
    timer = 0;
    if (phase === "accel") pendingStop = true;
    else beginBrake(false);
    return true;
  }

  /* Cierra el giro con un tiempo ya conocido (lo usa el modo phygital cuando
     el servidor detiene el reloj, sin depender de que la pestaña esté activa). */
  function settle(elapsed) {
    if (!running) return false;
    stopAt = typeof elapsed === "number" ? Math.max(0, elapsed) : Math.max(0, (performance.now() - startAt) / 1000);
    clearTimeout(timer);
    timer = 0;
    if (phase !== "brake") beginBrake(false);
    angle = brake ? brake.to : faceIndex * 60 + 30;
    finish();
    return true;
  }

  function abort() {
    if (!running) return false;
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(timer);
    timer = 0;
    running = false;
    phase = "idle";
    pendingStop = false;
    brake = null;
    timedOut = false;
    hooks = {};
    return true;
  }

  function reset() {
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(timer);
    timer = 0;
    running = false;
    phase = "idle";
    pendingStop = false;
    timedOut = false;
    brake = null;
    angle = 0;
    clearLanded();
    if (rotator) setAngle(0);
    if (ring) {
      ring.style.stroke = "#e8e337";
      setRing(0);
    }
    if (reelStrip) {
      reelStrip.classList.remove("is-spinning");
      centerReel(0);
    }
  }

  SHOTNOBYL.Perinola = {
    build: build,
    start: start,
    stop: stop,
    brakeAt: brakeAt,
    settle: settle,
    abort: abort,
    reset: reset,
    isRunning: function () {
      return running;
    }
  };
})(window);
