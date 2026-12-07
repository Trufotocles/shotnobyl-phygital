"use strict";

(function (global) {
  const COLORS = {
    green: "#00ff00",
    cyan: "#00ffff",
    magenta: "#ff00ff",
    red: "#ff0000"
  };

  /* Mesa en horizontal: zona de armado a la izquierda y bandeja a la
     derecha. Sus medidas son independientes de la carta: crece con el
     canvas disponible, no con el tamaño de la carta. */
  const BUILD = { x: 0.01, y: 0.01, w: 0.612, h: 0.98 };
  const TRAY = { x: 0.65, y: 0.01, w: 0.34, h: 0.98 };
  const SYMBOL_ORDER = ["green", "cyan", "magenta", "red"];
  /* tira_patrones.svg: cuatro recuadros de 100x100 en x=14,128,242,356, y=14. */
  const SYMBOL_SRC = "assets/cubos/tira_patrones.svg";
  const SYMBOL_CROP = { x: 14, y: 14, size: 100, step: 114 };

  function clamp(value, min, max) { return value < min ? min : value > max ? max : value; }
  function lerp(from, to, amount) { return from + (to - from) * amount; }

  /* ============================================================
     SNAP DE ARISTAS RECTAS — BLOQUE INDEPENDIENTE Y DESACTIVABLE

     Alinea el cubo que se arrastra con las aristas de los demás en
     AMBOS ejes: centros en la misma columna/fila y contacto lateral
     o vertical a un cubo de distancia. El paso se calcula en PÍXELES
     del tablero y se convierte a coordenadas normalizadas por eje;
     así el contacto vertical se ve igual que el horizontal aunque
     el canvas sea más ancho que alto. Solo ajusta la intención que
     se envía al servidor; la autoridad sigue siendo el servidor.

     Para volver al movimiento libre, cambiar enabled a false:
       EDGE_SNAP.enabled = false;
     o desde la consola:
       window.PhygitalEdgeSnap.enabled = false;
     ============================================================ */
  const EDGE_SNAP = {
    enabled: true,
    pixels: 12,
    gap: 1,
    minGap: 0.0705
  };
  global.PhygitalEdgeSnap = EDGE_SNAP;

  function snapEdgePoint(x, y, options) {
    if (!EDGE_SNAP.enabled || options.phase !== "building") return { x: x, y: y };
    const width = Math.max(1, options.width || 1);
    const height = Math.max(1, options.height || 1);
    const thresholdX = EDGE_SNAP.pixels / width;
    const thresholdY = EDGE_SNAP.pixels / height;
    const size = (options.cubeSize || Math.min(width, height) * 0.13) + EDGE_SNAP.gap;
    const stepX = size / width;
    const stepY = size / height;
    const others = (options.cubes || []).filter(function (cube) {
      return cube.id !== options.excludeId;
    }).map(function (cube) {
      const point = options.positions && options.positions.get(cube.id);
      return { x: point ? point.x : cube.x, y: point ? point.y : cube.y };
    });
    if (!others.length) return { x: x, y: y };

    function free(px, py) {
      return others.every(function (other) {
        return Math.hypot(other.x - px, other.y - py) >= EDGE_SNAP.minGap;
      });
    }

    let snappedX = x;
    let bestX = thresholdX;
    for (const other of others) {
      const candidates = [other.x - stepX, other.x, other.x + stepX];
      for (const candidate of candidates) {
        const distance = Math.abs(x - candidate);
        if (distance <= bestX && free(candidate, y)) {
          bestX = distance;
          snappedX = candidate;
        }
      }
    }

    let snappedY = y;
    let bestY = thresholdY;
    for (const other of others) {
      const candidates = [other.y - stepY, other.y, other.y + stepY];
      for (const candidate of candidates) {
        const distance = Math.abs(y - candidate);
        if (distance <= bestY && free(snappedX, candidate)) {
          bestY = distance;
          snappedY = candidate;
        }
      }
    }

    return { x: clamp(snappedX, 0, 1), y: clamp(snappedY, 0, 1) };
  }
  /* FIN BLOQUE SNAP */

  function roundRect(ctx, x, y, w, h, r) {
    if (typeof ctx.roundRect === "function") { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); return; }
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  class PhygitalBoard {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.interactive = Boolean(options.interactive);
      this.compact = Boolean(options.compact);
      this.cubeScale = options.cubeScale || 0.085;
      this.onGrab = options.onGrab || function () {};
      this.onMove = options.onMove || function () {};
      this.onRelease = options.onRelease || function () {};

      this.players = new Map();
      this.cubes = [];
      this.targets = new Map();
      this.display = new Map();

      this.localPlayerId = options.localPlayerId || null;
      this.heldCubeId = null;
      this.pendingGrab = null;
      this.pointerActive = false;
      this.pointerId = null;
      this.lastMoveAt = 0;
      this.lastPoint = null;
      this.phase = "lobby";

      this.symbolSheet = new Image();
      this.symbolSheet.src = SYMBOL_SRC;

      this.running = false;
      this.raf = 0;
      this.width = 1;
      this.height = 1;
      this.dpr = 1;

      this.onResize = this.resize.bind(this);
      this.onFrame = this.frame.bind(this);
      this.onPointerDown = this.handlePointerDown.bind(this);
      this.onPointerMove = this.handlePointerMove.bind(this);
      this.onPointerUp = this.handlePointerUp.bind(this);

      this.resize();
      global.addEventListener("resize", this.onResize);
      if (global.ResizeObserver) {
        this.resizeObserver = new ResizeObserver(this.onResize);
        this.resizeObserver.observe(canvas);
      }

      if (this.interactive) {
        canvas.addEventListener("pointerdown", this.onPointerDown);
        canvas.addEventListener("pointermove", this.onPointerMove);
        canvas.addEventListener("pointerup", this.onPointerUp);
        canvas.addEventListener("pointercancel", this.onPointerUp);
      }

      this.start();
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.raf = requestAnimationFrame(this.onFrame);
    }

    destroy() {
      this.running = false;
      cancelAnimationFrame(this.raf);
      global.removeEventListener("resize", this.onResize);
      if (this.resizeObserver) this.resizeObserver.disconnect();
      this.canvas.removeEventListener("pointerdown", this.onPointerDown);
      this.canvas.removeEventListener("pointermove", this.onPointerMove);
      this.canvas.removeEventListener("pointerup", this.onPointerUp);
      this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const dpr = Math.min(global.devicePixelRatio || 1, 2);
      this.dpr = dpr;
      this.width = Math.max(1, Math.round(rect.width));
      this.height = Math.max(1, Math.round(rect.height));
      this.canvas.width = Math.round(this.width * dpr);
      this.canvas.height = Math.round(this.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    setState(state = {}) {
      if (Array.isArray(state.players)) {
        this.players = new Map(state.players.map(p => [p.id, p]));
      }
      if (Array.isArray(state.cubes)) {
        this.cubes = state.cubes;
        const validIds = new Set(this.cubes.map(c => c.id));
        for (const id of this.display.keys()) {
          if (!validIds.has(id)) this.display.delete(id);
        }
        for (const cube of this.cubes) {
          this.targets.set(cube.id, { x: cube.x, y: cube.y });
          if (!this.display.has(cube.id)) {
            this.display.set(cube.id, { x: cube.x, y: cube.y });
          }
        }
        if (this.heldCubeId) {
          const held = this.cubes.find(c => c.id === this.heldCubeId);
          if (!held || (held.heldBy != null && held.heldBy !== this.localPlayerId)) {
            this.clearHeld();
          }
        }
      }
    }

    setLocalPlayer(playerId) { this.localPlayerId = playerId || null; }
    setPhase(phase) {
      this.phase = phase;
      if (phase !== "building") this.clearHeld();
    }

    getHeldCubeId() { return this.heldCubeId; }

    confirmGrab(cubeId) {
      if (this.pendingGrab !== cubeId) return;
      this.pendingGrab = null;
      this.heldCubeId = cubeId;
      if (!this.pointerActive) {
        const id = this.heldCubeId;
        const raw = this.lastPoint || { x: 0.5, y: 0.5 };
        const point = this.snapPoint(raw.x, raw.y, id);
        this.display.set(id, { x: point.x, y: point.y });
        this.targets.set(id, { x: point.x, y: point.y });
        this.clearHeld();
        this.onRelease(id, point.x, point.y);
      }
    }

    /* Movimiento ajeno: el servidor ya validó la posición. */
    remoteMove(cubeId, x, y) {
      if (cubeId === this.heldCubeId || cubeId === this.pendingGrab) return;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const cube = this.cubes.find(c => c.id === cubeId);
      if (cube) { cube.x = x; cube.y = y; }
      this.targets.set(cubeId, { x: x, y: y });
      if (!this.display.has(cubeId)) this.display.set(cubeId, { x: x, y: y });
    }

    rejectGrab() {
      this.pendingGrab = null;
      this.heldCubeId = null;
      this.pointerActive = false;
      this.pointerId = null;
      this.lastMoveAt = 0;
    }

    clearHeld() {
      this.heldCubeId = null;
      this.pendingGrab = null;
      this.pointerActive = false;
      this.pointerId = null;
      this.lastMoveAt = 0;
      this.lastPoint = null;
    }

    releaseHeld() {
      if (!this.heldCubeId) return false;
      const cubeId = this.heldCubeId;
      const point = this.lastPoint;
      if (point) {
        this.display.set(cubeId, { x: point.x, y: point.y });
        this.targets.set(cubeId, { x: point.x, y: point.y });
      }
      this.clearHeld();
      this.onRelease(cubeId, point && point.x, point && point.y);
      return true;
    }

    pointFromEvent(event) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
        y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
        px: event.clientX - rect.left,
        py: event.clientY - rect.top
      };
    }

    /* Entrada del bloque SNAP: la usan los tres caminos de movimiento. */
    snapPoint(x, y, cubeId) {
      return snapEdgePoint(x, y, {
        phase: this.phase,
        width: this.width,
        height: this.height,
        cubeSize: this.cubeSize(),
        cubes: this.cubes,
        positions: this.targets,
        excludeId: cubeId
      });
    }

    cubeSize() {
      /* Tamaño visible alineado con el servidor (BOARD.cubeSize=0.07) para
         que el hit box coincida con lo que se ve en pantalla. */
      const base = Math.min(this.width, this.height) * (global.matchMedia && global.matchMedia("(max-width: 720px)").matches ? 0.13 : 0.095);
      return Math.max(30, base);
    }

    pixelFor(cube, size) {
      const point = this.display.get(cube.id) || { x: cube.x, y: cube.y };
      const half = size / 2 + 3;
      return {
        x: clamp(point.x * this.width, half, this.width - half),
        y: clamp(point.y * this.height, half, this.height - half)
      };
    }

    findCubeAt(px, py) {
      const size = this.cubeSize();
      const hit = size / 2 + Math.max(4, size * 0.08);
      let best = null, bestScore = Infinity;
      for (const cube of this.cubes) {
        const point = this.pixelFor(cube, size);
        const distance = Math.hypot(point.x - px, point.y - py);
        if (distance > hit) continue;
        const score = distance + (cube.heldBy != null ? size : 0);
        if (score < bestScore) { best = cube; bestScore = score; }
      }
      return best;
    }

    handlePointerDown(event) {
      if (!this.interactive || this.phase !== "building") return;
      if (this.heldCubeId) return;
      const point = this.pointFromEvent(event);
      const cube = this.findCubeAt(point.px, point.py);
      if (!cube) return;
      if (cube.heldBy != null && cube.heldBy !== this.localPlayerId) return;
      event.preventDefault();
      this.pointerActive = true;
      this.pointerId = event.pointerId;
      this.heldCubeId = cube.id;
      this.pendingGrab = cube.id;
      this.lastPoint = { x: point.x, y: point.y };
      this.display.set(cube.id, { x: point.x, y: point.y });
      if (this.canvas.setPointerCapture) { try { this.canvas.setPointerCapture(event.pointerId); } catch (e) {} }
      this.onGrab(cube.id);
    }

    handlePointerMove(event) {
      if (!this.heldCubeId || !this.pointerActive) return;
      const raw = this.pointFromEvent(event);
      const point = this.snapPoint(raw.x, raw.y, this.heldCubeId);
      this.lastPoint = { x: point.x, y: point.y };
      this.display.set(this.heldCubeId, { x: point.x, y: point.y });
      const now = performance.now();
      if (now - this.lastMoveAt >= 33) {
        this.lastMoveAt = now;
        this.onMove(this.heldCubeId, point.x, point.y);
      }
      event.preventDefault();
    }

    handlePointerUp(event) {
      if (!this.pointerActive) return;
      this.pointerActive = false;
      if (!this.heldCubeId) return;
      const raw = this.pointFromEvent(event);
      const cubeId = this.heldCubeId;
      const point = this.snapPoint(raw.x, raw.y, cubeId);
      this.lastPoint = { x: point.x, y: point.y };
      this.display.set(cubeId, { x: point.x, y: point.y });
      // Fija target local al soltar: evita que interpolate() lo anime
      // hacia la posicion vieja (bandeja) mientras llega el estado del server.
      this.targets.set(cubeId, { x: point.x, y: point.y });
      this.onMove(cubeId, point.x, point.y);
      this.clearHeld();
      this.onRelease(cubeId, point.x, point.y);
    }

    frame() {
      if (!this.running) return;
      this.raf = requestAnimationFrame(this.onFrame);
      const ctx = this.ctx;
      const width = this.width;
      const height = this.height;
      ctx.clearRect(0, 0, width, height);
      this.drawTable(ctx, width, height);
      this.interpolate();
      const size = this.cubeSize();
      const held = this.cubes.find(c => c.id === this.heldCubeId);
      for (const cube of this.cubes) {
        if (held && cube.id === held.id) continue;
        this.drawCube(ctx, cube, size);
      }
      if (held) this.drawCube(ctx, held, size);
    }

    interpolate() {
      for (const cube of this.cubes) {
        const target = this.targets.get(cube.id);
        const display = this.display.get(cube.id);
        if (!target || !display) continue;
        if (cube.id === this.heldCubeId) continue;
        display.x = lerp(display.x, target.x, 0.28);
        display.y = lerp(display.y, target.y, 0.28);
        if (Math.abs(display.x - target.x) < 0.0006) display.x = target.x;
        if (Math.abs(display.y - target.y) < 0.0006) display.y = target.y;
      }
    }

    drawTable(ctx, width, height) {
      ctx.fillStyle = "#0b0a0d";
      ctx.fillRect(0, 0, width, height);
      const buildX = BUILD.x * width;
      const buildY = BUILD.y * height;
      const buildW = BUILD.w * width;
      const buildH = BUILD.h * height;
      const trayX = TRAY.x * width;
      const trayY = TRAY.y * height;
      const trayW = TRAY.w * width;
      const trayH = TRAY.h * height;

      /* Zona de armado: tamaño propio, sin depender de la carta. */
      ctx.fillStyle = "rgba(242, 235, 216, 0.055)";
      roundRect(ctx, buildX, buildY, buildW, buildH, 12);
      ctx.fill();
      ctx.save();
      ctx.setLineDash([9, 7]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(232, 227, 55, 0.5)";
      roundRect(ctx, buildX, buildY, buildW, buildH, 12);
      ctx.stroke();
      ctx.restore();

      /* Bandeja lateral: independiente de la carta y sin rótulos que queden
         tapados por los cubos. */
      ctx.fillStyle = "rgba(242, 235, 216, 0.028)";
      roundRect(ctx, trayX, trayY, trayW, trayH, 12);
      ctx.fill();
      ctx.strokeStyle = "rgba(242, 235, 216, 0.14)";
      ctx.lineWidth = 1;
      roundRect(ctx, trayX, trayY, trayW, trayH, 12);
      ctx.stroke();
    }

    drawCube(ctx, cube, size) {
      const point = this.pixelFor(cube, size);
      const color = COLORS[cube.color] || "#f2ebd8";
      const half = size / 2;
      const radius = size * 0.18;
      const heldBy = cube.heldBy ? this.players.get(cube.heldBy) : null;
      const isLocal = cube.heldBy && cube.heldBy === this.localPlayerId;

      ctx.save();
      ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
      roundRect(ctx, point.x - half + 3, point.y - half + 4, size, size, radius);
      ctx.fill();

      ctx.fillStyle = color;
      roundRect(ctx, point.x - half, point.y - half, size, size, radius);
      ctx.fill();
      ctx.lineWidth = Math.max(2, size * 0.045);
      ctx.strokeStyle = "#0b0a0d";
      ctx.stroke();

      ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
      ctx.lineWidth = Math.max(1, size * 0.035);
      ctx.beginPath();
      ctx.moveTo(point.x - half + radius, point.y - half + size * 0.08);
      ctx.lineTo(point.x + half - radius, point.y - half + size * 0.08);
      ctx.stroke();

      this.drawCubeSymbol(ctx, cube.color, point.x, point.y, size);

      if (heldBy) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, half + size * 0.12, 0, Math.PI * 2);
        ctx.strokeStyle = heldBy.color || "#f2ebd8";
        ctx.lineWidth = Math.max(2, size * 0.06);
        ctx.stroke();
        const badgeRadius = size * 0.19;
        const badgeX = point.x + half - size * 0.02;
        const badgeY = point.y - half + size * 0.02;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, badgeRadius, 0, Math.PI * 2);
        ctx.fillStyle = heldBy.color || "#f2ebd8";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#0b0a0d";
        ctx.stroke();
        ctx.fillStyle = "#0b0a0d";
        ctx.font = `700 ${Math.max(9, size * 0.26)}px "Barlow Condensed", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(heldBy.name || "?").slice(0, 1).toUpperCase(), badgeX, badgeY + 1);
      }

      if (isLocal) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, half + size * 0.2, 0, Math.PI * 2);
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = "#f2ebd8";
        ctx.lineWidth = Math.max(1.5, size * 0.035);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.restore();
    }

    drawCubeSymbol(ctx, color, x, y, size) {
      const index = SYMBOL_ORDER.indexOf(color);
      const sheet = this.symbolSheet;
      if (index >= 0 && sheet && sheet.complete && sheet.naturalWidth) {
        const side = size * 0.64;
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(
          sheet,
          SYMBOL_CROP.x + index * SYMBOL_CROP.step, SYMBOL_CROP.y,
          SYMBOL_CROP.size, SYMBOL_CROP.size,
          x - side / 2, y - side / 2, side, side
        );
        ctx.restore();
        return;
      }
      /* Mientras carga el SVG se dibuja un marcador equivalente. */
      const unit = size * 0.19;
      ctx.save();
      ctx.strokeStyle = "rgba(11, 10, 13, 0.72)";
      ctx.lineWidth = Math.max(1.5, size * 0.04);
      if (color === "green") {
        ctx.beginPath();
        ctx.arc(x, y, unit, 0, Math.PI * 2);
        ctx.stroke();
      } else if (color === "cyan") {
        roundRect(ctx, x - unit, y - unit, unit * 2, unit * 2, unit * 0.25);
        ctx.stroke();
      } else if (color === "magenta") {
        ctx.beginPath();
        ctx.moveTo(x, y - unit);
        ctx.lineTo(x + unit, y + unit);
        ctx.lineTo(x - unit, y + unit);
        ctx.closePath();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(x - unit, y - unit);
        ctx.lineTo(x + unit, y + unit);
        ctx.moveTo(x + unit, y - unit);
        ctx.lineTo(x - unit, y + unit);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  global.PhygitalBoard = PhygitalBoard;
})(window);
