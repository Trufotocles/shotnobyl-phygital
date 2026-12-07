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
  const SYMBOL_SRC = "/assets/cubos/tira_patrones.svg";
  const SYMBOL_CROP = { x: 14, y: 14, size: 100, step: 114 };

  function clamp(value, min, max) { return value < min ? min : value > max ? max : value; }
  function lerp(from, to, amount) { return from + (to - from) * amount; }

  /* ============================================================
     SNAP A GRILLA DE ARMADO - V2 (BLOQUE INDEPENDIENTE)

     Grilla fija sobre la zona de armado (BUILD). El tamaño de celda
     es el del cubo (0.07) y el paso de snap es la mitad (0.035), de
     modo que hay puntos en aristas/intersecciones y también en los
     puntos medios. Así se pueden colocar cubos centrados o a medio
     paso según el patrón.

     - Solo actúa dentro de la zona de armado y durante "building".
     - No solapa: si el punto de grilla más cercano colisiona con otro
       cubo, se busca el punto libre más cercano.
     - Solo ajusta la intención enviada al servidor; la autoridad sigue
       siendo el servidor.

     Para volver al movimiento libre:
       window.PhygitalGridSnap.enabled = false;
     ============================================================ */
  const GRID_SNAP = {
    enabled: true,
    cell: 0.07,        // tamaño de celda = tamaño de cubo
    step: 0.035,       // medio cubo: aristas + puntos medios
    pad: 0.04,         // margen interno para que el cubo no salga de la zona
    minGap: 0.0705,    // distancia mínima entre centros (igual a 1 cubo)
    search: 4          // radio de búsqueda en pasos cuando el punto choca
  };
  global.PhygitalGridSnap = GRID_SNAP;

  function buildZoneRect() {
    return {
      x0: BUILD.x + GRID_SNAP.pad,
      y0: BUILD.y + GRID_SNAP.pad,
      x1: BUILD.x + BUILD.w - GRID_SNAP.pad,
      y1: BUILD.y + BUILD.h - GRID_SNAP.pad
    };
  }

  function nearestGrid(value, min, max, step) {
    // Múltiplos limpios (vértices y puntos medios), sin offset de origen.
    const snapped = Math.round(value / step) * step;
    return clamp(snapped, min, max);
  }

  function snapGridPoint(x, y, options) {
    if (!GRID_SNAP.enabled || options.phase !== "building") return { x: x, y: y };

    const others = (options.cubes || []).filter(function (cube) {
      return cube.id !== options.excludeId;
    }).map(function (cube) {
      const point = options.positions && options.positions.get(cube.id);
      return { x: point ? point.x : cube.x, y: point ? point.y : cube.y };
    });

    const gapX = Math.max(GRID_SNAP.minGap, (options.cubeSize || 0) / (options.width || 1));
    const gapY = Math.max(GRID_SNAP.minGap, (options.cubeSize || 0) / (options.height || 1));

    function free(px, py) {
      return others.every(function (other) {
        const dx = Math.abs(other.x - px);
        const dy = Math.abs(other.y - py);
        return !(dx < gapX && dy < gapY);
      });
    }

    const zone = buildZoneRect();
    const inBuild = x >= BUILD.x && x <= BUILD.x + BUILD.w && y >= BUILD.y && y <= BUILD.y + BUILD.h;

    let candidates;
    if (inBuild) {
      // Zona de armado: grilla de vértices (cubo) + puntos medios (medio cubo).
      const baseX = nearestGrid(x, zone.x0, zone.x1, GRID_SNAP.step);
      const baseY = nearestGrid(y, zone.y0, zone.y1, GRID_SNAP.step);
      candidates = [];
      const maxR = GRID_SNAP.search;
      for (let dy = -maxR; dy <= maxR; dy++) {
        for (let dx = -maxR; dx <= maxR; dx++) {
          candidates.push({
            x: clamp(baseX + dx * GRID_SNAP.step, zone.x0, zone.x1),
            y: clamp(baseY + dy * GRID_SNAP.step, zone.y0, zone.y1)
          });
        }
      }
    } else {
      // Bandeja/hueco: sin grilla, pero sin permitir superposición. Se busca
      // un hueco libre alrededor del puntero.
      candidates = [];
      const span = Math.max(gapX, gapY);
      for (let k = 0; k <= GRID_SNAP.search * 2; k++) {
        const off = k * span * 0.5;
        for (let a = 0; a < 8; a++) {
          const ang = a * Math.PI / 4;
          candidates.push({
            x: clamp(x + Math.cos(ang) * off, 0, 1),
            y: clamp(y + Math.sin(ang) * off, 0, 1)
          });
        }
      }
    }

    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!free(c.x, c.y)) continue;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bestDist) { bestDist = d; best = { x: c.x, y: c.y }; }
    }
    // Sin hueco libre cerca: mantener la posición actual (nunca saltar a un
    // punto ocupado, que produciría superposición visual).
    return best || (options.current || { x: x, y: y });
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
      return snapGridPoint(x, y, {
        phase: this.phase,
        width: this.width,
        height: this.height,
        cubeSize: this.cubeSize(),
        cubes: this.cubes,
        positions: this.targets,
        excludeId: cubeId,
        current: this.display.get(cubeId) || null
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

      /* Grilla de armado V2: intersecciones y puntos medios. */
      this.drawBuildGrid(ctx, buildX, buildY, buildW, buildH);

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

    drawBuildGrid(ctx, buildX, buildY, buildW, buildH) {
      if (!GRID_SNAP.enabled) return;
      const zone = buildZoneRect();
      const x0 = zone.x0 * this.width;
      const y0 = zone.y0 * this.height;
      const x1 = zone.x1 * this.width;
      const y1 = zone.y1 * this.height;
      const stepX = GRID_SNAP.step * this.width;
      const stepY = GRID_SNAP.step * this.height;
      if (stepX < 2 || stepY < 2) return;
      // Origen limpio (múltiplos del paso) para que coincida con el snap.
      const startX = Math.ceil(x0 / stepX) * stepX;
      const startY = Math.ceil(y0 / stepY) * stepY;

      ctx.save();
      // Lineas finas en cada paso (medios incluidos)
      ctx.strokeStyle = "rgba(232, 227, 55, 0.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = startX; x <= x1 + 0.5; x += stepX) {
        const xx = Math.round(x) + 0.5;
        ctx.moveTo(xx, y0); ctx.lineTo(xx, y1);
      }
      for (let y = startY; y <= y1 + 0.5; y += stepY) {
        const yy = Math.round(y) + 0.5;
        ctx.moveTo(x0, yy); ctx.lineTo(x1, yy);
      }
      ctx.stroke();

      // Nodos: punto medio pequeno, interseccion de celda completa mas visible.
      for (let gx = 0, x = startX; x <= x1 + 0.5; gx++, x = startX + gx * stepX) {
        for (let gy = 0, y = startY; y <= y1 + 0.5; gy++, y = startY + gy * stepY) {
          const major = (gx % 2 === 0) && (gy % 2 === 0);
          ctx.fillStyle = major ? "rgba(232, 227, 55, 0.22)" : "rgba(242, 235, 216, 0.10)";
          ctx.beginPath();
          ctx.arc(x, y, major ? 1.8 : 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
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
