"use strict";

const MAX_PLAYERS = 8;
const ROOM_CODE_LENGTH = 4;
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const CUBE_COLORS = [
  { id: "green", label: "Verde", hex: "#00ff00" },
  { id: "cyan", label: "Cian", hex: "#00ffff" },
  { id: "magenta", label: "Magenta", hex: "#ff00ff" },
  { id: "red", label: "Rojo", hex: "#ff0000" }
];

const CUBE_INVENTORY = [
  "green", "green", "green", "green",
  "cyan", "cyan", "cyan", "cyan",
  "magenta", "magenta", "magenta", "magenta",
  "red"
];

const PLAYER_COLORS = [
  "#f9ac38", "#9753aa", "#74dca1", "#ed4c3e",
  "#e8e337", "#81c163", "#b6ff3b", "#aef23a"
];

const PLAYER_NAME_MAX = 16;

/* El servidor es la autoridad del reloj y del mazo. */
const CARD_TOTAL = 28;
const TURN_DURATION_MIN = 15;
const TURN_DURATION_MAX = 25;
const FACE_COUNT = 6;
const REACTOR_START = 4;
const REACTOR_WIN = 8;
const REACTOR_LOSE = 0;

const BOARD = {
  /* Mesa en horizontal: armado a la izquierda y bandeja a la derecha.
     La zona de armado no está ligada al tamaño de la carta. */
  build: { x: 0.01, y: 0.01, w: 0.612, h: 0.98 },
  tray: { x: 0.65, y: 0.01, w: 0.34, h: 0.98 },
  cubeSize: 0.07
};

/* Distancia mínima entre centros: el tamaño visual de un cubo. Si dos cubos
   quedan más cerca, el servidor considera que se solaparon. */
const CUBE_MIN_DISTANCE = BOARD.cubeSize;

function initialCubePositions() {
  /* Dos columnas por siete filas dentro de la bandeja lateral. */
  const positions = [];
  const columns = 2;
  const rows = 7;
  const startX = 0.72;
  const startY = 0.07;
  const stepX = 0.18;
  const stepY = 0.14;
  const total = 13;
  let index = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns && index < total; col++) {
      positions.push({ x: startX + col * stepX, y: startY + row * stepY });
      index++;
    }
  }
  return positions;
}

module.exports = {
  MAX_PLAYERS,
  ROOM_CODE_LENGTH,
  ROOM_CODE_ALPHABET,
  CUBE_COLORS,
  CUBE_INVENTORY,
  PLAYER_COLORS,
  PLAYER_NAME_MAX,
  CARD_TOTAL,
  TURN_DURATION_MIN,
  TURN_DURATION_MAX,
  FACE_COUNT,
  REACTOR_START,
  REACTOR_WIN,
  REACTOR_LOSE,
  BOARD,
  CUBE_MIN_DISTANCE,
  initialCubePositions
};
