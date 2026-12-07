(function (global) {
  "use strict";

  var SHOTNOBYL = (global.SHOTNOBYL = global.SHOTNOBYL || {});

  var CONFIG = {
    duration: { min: 15, max: 25 },
    start: 4,
    win: 8,
    lose: 0,
    faces: [
      {
        id: 1,
        label: "TÚ",
        short: "TÚ",
        img: "/assets/caras/cara_1_sq.png",
        color: "#f9ac38",
        desc: "El líder de la ronda bebe un shot."
      },
      {
        id: 2,
        label: "A TU IZQUIERDA Y DERECHA",
        short: "IZQ + DER",
        img: "/assets/caras/cara_2_sq.png",
        color: "#9753aa",
        desc: "Los jugadores adyacentes beben un shot."
      },
      {
        id: 3,
        label: "TÚ Y OTRO QUE ELIJAS",
        short: "TÚ + 1",
        img: "/assets/caras/cara_3_sq.png",
        color: "#74dca1",
        desc: "Tú y otro jugador que elijas beben un shot."
      },
      {
        id: 4,
        label: "QUIEN TÚ ELIJAS",
        short: "ELIGE",
        img: "/assets/caras/cara_4_sq.png",
        color: "#e8e337",
        desc: "Señala a un jugador de la mesa: ese bebe."
      },
      {
        id: 5,
        label: "TODOS",
        short: "TODOS",
        img: "/assets/caras/cara_5_sq.png",
        color: "#ed4c3e",
        desc: "La mesa entera bebe un shot."
      },
      {
        id: 6,
        label: "NADIE",
        short: "NADIE",
        img: "/assets/caras/cara_6_sq.png",
        color: "#81c163",
        desc: "Nadie bebe. Esta vez se salvan."
      }
    ],
    levels: [
      { color: "#df154b", zone: "NÚCLEO FUNDIDO", short: "FUNDIDO", temp: 820, rad: 42.0, tempPct: 100, radPct: 100 },
      { color: "#ed4c3e", zone: "ALERTA ROJA", short: "CRÍTICO", temp: 715, rad: 33.5, tempPct: 88, radPct: 82 },
      { color: "#ee6a3a", zone: "SOBRECALENTAMIENTO", short: "SOBRECAL.", temp: 620, rad: 26.0, tempPct: 75, radPct: 64 },
      { color: "#f9ac38", zone: "TENSIÓN TÉRMICA", short: "TENSIÓN", temp: 485, rad: 19.5, tempPct: 60, radPct: 48 },
      { color: "#e8e337", zone: "ZONA NEUTRA", short: "ESTABLE", temp: 350, rad: 12.0, tempPct: 44, radPct: 30 },
      { color: "#b6ff3b", zone: "OPERACIÓN ÓPTIMA", short: "ÓPTIMO", temp: 300, rad: 9.5, tempPct: 37, radPct: 24 },
      { color: "#81c163", zone: "ESTABILIDAD ALTA", short: "CALMA", temp: 245, rad: 7.0, tempPct: 30, radPct: 17 },
      { color: "#74dca1", zone: "CONTENIDO TOTAL", short: "CONTENIDO", temp: 190, rad: 4.5, tempPct: 23, radPct: 11 },
      { color: "#aef23a", zone: "NÚCLEO ESTABILIZADO", short: "VICTORIA", temp: 130, rad: 1.5, tempPct: 16, radPct: 4 }
    ],
    /* Cartas de patrón impresas: 28 diseños + reverso. */
    cards: {
      total: 28,
      dir: "/assets/cartas/",
      pattern: "carta_%02d.webp",
      back: "/assets/cartas/carta_reverso.webp"
    },
    storage: {
      record: "shotnobyl.record",
      sound: "shotnobyl.sound"
    },
    /* Supabase: credenciales del proyecto. Reemplaza los placeholders con los
       valores reales de tu proyecto (Settings -> API en el dashboard). */
    supabase: {
      url: "https://ilhmuopdtclrxeedpttv.supabase.co",
      anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlsaG11b3BkdGNscnhlZWRwdHR2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI5NTI1MjEsImV4cCI6MjEwODUyODUyMX0._l3pixu7wf0AdiBmBa820pbJsYnbrL3wSadKeW-946Q"
    }
  };

  /* En una parada manual el reloj no reparte consecuencia: muestra siempre la
     cara TODOS y el grupo decide. El NADIE se usa cuando nadie bebe. */
  CONFIG.stopFace = CONFIG.faces[4];
  CONFIG.safeFace = CONFIG.faces[5];

  var util = {
    randInt: function (min, max) {
      var n;
      if (global.crypto && global.crypto.getRandomValues) {
        var buf = new Uint32Array(1);
        global.crypto.getRandomValues(buf);
        n = buf[0];
      } else {
        n = Math.floor(Math.random() * 4294967296);
      }
      return min + (n % (max - min + 1));
    },
    clamp: function (v, min, max) {
      return v < min ? min : v > max ? max : v;
    },
    pad: function (n) {
      return String(n).length < 2 ? "0" + n : String(n);
    },
    el: function (id) {
      return document.getElementById(id);
    },
    qs: function (sel, root) {
      return (root || document).querySelector(sel);
    },
    storeGet: function (key) {
      try {
        return global.localStorage.getItem(key);
      } catch (e) {
        return null;
      }
    },
    storeSet: function (key, value) {
      try {
        global.localStorage.setItem(key, value);
      } catch (e) {}
    }
  };

  SHOTNOBYL.CONFIG = CONFIG;
  SHOTNOBYL.util = util;
})(window);
