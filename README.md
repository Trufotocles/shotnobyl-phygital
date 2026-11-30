# SHOTNOBYL · Protocolo 04

Compañero digital para **SHOTNOBYL**, el juego cooperativo de reflejos, alcohol y
supervivencia nuclear de Thorulf & Nagash. La app reemplaza el reloj atómico y
el medidor de radiación; las 28 cartas de patrón (hoja de impresión A4) y los
13 cubos siguen siendo físicos.

## Qué incluye

- **Reloj atómico de 6 caras** con duración secreta de 15–25 s, frenado animado,
  alarma al agotarse el tiempo y resultado ilustrado.
- **Carta de patrón por turno**: al girar el reloj se roba una de las **28
  cartas** de la hoja de impresión (`Prueba Shotnobyl A4.pdf`, se ignora la
  última página). El mazo se baraja al inicio y **no se repite ninguna carta
  durante la sesión**; se muestra el reverso hasta girar y la carta activa queda
  a la derecha del reloj. El botón **REINICIO DE REACTOR** vuelve a barajar.
- **Carta 28 · TODOS BEBEN**: la última carta del mazo no se negocia. Cuando
  sale, el turno termina siempre con **todos bebiendo** y el núcleo **−1**, sin
  pregunta de patrón (da igual cómo se detenga el reloj).
- **Medidor de radiación integrado en MÓDULO 02**: 9 casillas (explosión ↔
  victoria) junto al núcleo (temperatura, radiación y zona), con el aviso
  centrado *«¡Si el medidor toca el extremo rojo, el reactor explota. Si toca
  el verde, el equipo gana.»* debajo del título. En celular, cabecera +
  MÓDULO 01 (reloj y carta) + MÓDULO 02 caben **sin hacer scroll**.
- **Resolución de turno**: el reloj se detiene y la app muestra el aviso
  **«RELOJ ATÓMICO DETENIDO — Comparen el patrón y reporten»** (**EL GRUPO
  REPORTA**) con solo dos botones, **ARMADO** (verde) y **FALLIDO** (rojo), cada
  uno con su consecuencia integrada:
  - **ARMADO** → nadie bebe, núcleo **+1** (cara **NADIE**);
  - **FALLIDO** → todos beben, núcleo **−1** (cara **TODOS**);
  - tiempo agotado → acción del reloj atómico (cara aleatoria), núcleo **−1**.
- **Popup de resultado**: cada respuesta levanta una copia de la tarjeta de
  resultado durante **3,5 segundos** en el centro de la pantalla.
- **Franja de resumen** justo debajo de MÓDULO 02, en tres columnas del mismo
  ancho: **TIEMPO DE REACCIÓN**, el contador de **ACIERTOS / FALLOS** y el botón
  circular rojo **REINICIO DE REACTOR**.
- **Notas de campo · Procedimiento de estabilización** con cinco reglas (la
  quinta: *evita que el reactor explote*) y la tira de los **4 símbolos de
  patrón vectorizados en SVG** (nítidos a cualquier tamaño).
- **Bitácora de reactor**: tercera tarjeta del bloque inferior, del mismo tamaño
  que las Notas de campo. Lista cada turno resuelto (número, resultado, cara,
  tiempo y Δ de núcleo) y se vacía al reiniciar.
- **Sonido con pistas reales** (`assets/sonidos/*.mp3`): giro de la ruleta
  (se corta al detenerse), cuenta atrás de los últimos 4 segundos, patrón
  armado, patrón fallido / tiempo agotado, victoria y derrota. La alarma y los
  pitidos del contador se sintetizan con Web Audio.
- **Reglas integradas** en un modal tipo fanzine, diseño responsive y
  `prefers-reduced-motion`.

## Cómo ejecutarlo

No requiere build ni dependencias. Abre `index.html` directamente o sirve la
carpeta (recomendado: `servidor.py` responde **sin caché**, así el celular siempre
ve la última versión y con el MIME correcto para `.webp`):

```powershell
cd shotnobyl-app
python servidor.py
```

Equivalente sin caché-forzada: `python -m http.server 8765 --bind 0.0.0.0`

- PC: <http://127.0.0.1:8765>
- Celular en la misma red Wi-Fi: `http://TU_IP_LOCAL:8765` (p. ej.
  <http://192.168.1.6:8765>)
- Si el celular muestra una versión vieja: cierra la pestaña y ábrela de nuevo,
  o añade un `?n=1` al final de la URL.

## Controles

| Acción | Control |
| --- | --- |
| Iniciar / detener turno | **Icono central** de la rueda, **deslizando el dedo** sobre ella o `Enter` |
| Reportar si el patrón quedó armado | **ARMADO** (verde) / **FALLIDO** (rojo) en el aviso de parada |
| Reiniciar sistema | Botón circular rojo **REINICIO DE REACTOR** en la franja de resumen |
| Ver reglas | Botón **CÓMO JUGAR**, arriba a la derecha del letrero (el aviso **+18** queda justo encima) |

El icono central de la rueda indica el estado: **GIRA** en reposo, **PARA**
durando el giro y **CONFIRMAR** mientras espera la respuesta del grupo.

## Estructura

```
index.html          Marcado de la interfaz y modales
css/styles.css      Sistema visual completo (fanzine industrial)
js/config.js        Caras, niveles, cartas, duración y utilidades
js/perinola.js      Motor y render SVG del reloj atómico
js/reactor.js       Estado y pinta del medidor
js/app.js           Flujo de turnos, mazo de cartas, audio y estadísticas
assets/             Caras, cubos, fondos, texturas y assets/cartas/ (28 + reverso)
```

## Activación (muro de seguridad)
La app está protegida por un muro de activación con **Supabase**. Al cargar, se
comprueba si existe un token en `localStorage` (`shotnobyl_activado`). Si no
está activado, se muestra una pantalla que pide el código de la caja. El código
se valida contra la tabla `codigos_juego` de Supabase (límite de 3 dispositivos
por código). Una vez activado, el token se guarda en `localStorage` y la app se
revela.

Credenciales de Supabase en `js/config.js` (`CONFIG.supabase.url` y
`CONFIG.supabase.anonKey`). Para generar códigos iniciales, usa el CSV
`codigos_iniciales.csv` (100 códigos únicos `STN-XXXX-XXXX`).

Es un sitio estático: se puede subir tal cual a GitHub Pages, Netlify, Vercel o
cualquier hosting de archivos. Solo necesita conservar la estructura de carpetas.

## Versión phygital (servidor aparte)

Esta carpeta también contiene la capa multijugador. Corre en **puerto 8766**,
separado de `shotnobyl-app` (que usa **8765**). No hace falta Python ni build.

```powershell
cd "copia de trabajo"
node server/index.js
```

- Interfaz única (host y jugadores): <http://127.0.0.1:8766/> y
  <http://TU_IP_LOCAL:8766/control> sirven **exactamente la misma página**.
- Estado de una sala: `GET /api/rooms/XXXX`
- Salud: `GET /api/health`

**CREAR SALA** genera un código de 4 caracteres, un QR con
`/control?room=XXXX&join=1` y un enlace de host `/?room=XXXX&hostToken=...`. El
ack de `host:create` responde de inmediato: la sala aparece al instante con el
estado `GENERANDO QR…` y el código llega después por `room:qr` (cacheado por
sala, 256 px). **El QR se muestra en la barra de sesión de todos los dispositivos
(host y jugadores)**, no solo en el del host, para que cualquier móvil pueda
compartirlo. Al escanearlo, la página detecta el código, lo deja precargado y
resaltado, y muestra el nombre guardado **editable y seleccionado**. El jugador
confirma o cambia el nombre y pulsa **UNIRSE**; nunca entra automáticamente. El host
siempre es el **Jugador 1**, arranca como líder y **toma el nombre escrito en el
campo TU NOMBRE de la pantalla inicial** (o `JUGADOR 1` si se deja vacío). Todos
ven el mismo tablero, la misma carta y el mismo reloj; los botones se habilitan
por rol:

- **GIRAR / PARAR**: solo el **líder del turno** (aunque el host no sea líder).
  Si el host no es líder, conserva la gestión de sala pero no puede manejar el
  reloj. El líder actual se marca con una **insignia amarilla “★ LÍDER · GIRA
  EL RELOJ”** sobre el reloj, en su fila de jugador y en la barra de sesión;
  los demás ven el nombre del líder.
- **ARMADO / FALLIDO**: al parar el reloj, solo el líder ve estos dos botones
  **junto al tablero**, en la misma página (sin modal). El resultado se anuncia
  a todos y el liderato rota.
- **Crear sala, QR, expulsar, ceder host y REINICIO DE REACTOR**: solo el
  **host**, dentro de la misma interfaz. El botón de reinicio aparece desbloqueado
  solo para el host; un `host:reset` ajeno devuelve `not_host`.

### Gestión de sesión (bloque actual)

- **Unirse**: desde `/control`, solo en lobby entra directo si hay plaza; si la
  sala está llena o ya empezó el turno, entra en **lista de espera** (aparte del
  cupo de 8). Cada jugador, activo o en espera, recibe un token y rejoin
  automático. La espera se promueve por orden de llegada al liberarse una plaza
  (kick en lobby, cesión de host o `turnResolve`).
- **Expulsar**: solo el host, solo en lobby, con confirmación. El expulsado
  recibe `player:kicked`; su token queda invalidado. También se puede expulsar a
  alguien en la espera.
- **Cambiar host**: **CEDER Y SALIR**, con confirmación, a un jugador conectado.
  El elegido conserva su `playerId`, nombre y color, recibe un `hostToken` nuevo
  vía `host:granted` y hereda el liderato si el host saliente lo era. El host
  saliente recibe `host:revoked`, pierde su sesión y queda fuera de la sala. Si
  se corta la conexión del host, la sala espera su rejoin automático.
- **Líder**: rota al resolver cada turno (`turnResolve`) y también si el líder
  se desconecta o es expulsado.

### Turno autoritativo

El servidor elige la **carta del mazo (1–28, sin repetir)**, la **duración
(15–25 s)** y la **cara (1–6)** al girar, y emite `turn:started` a todos. El
reloj lo ejecuta el líder con `leader:spin` / `leader:stop`; un `leader:stop` con
`reason: "timeout"` se resuelve automáticamente como fallo. El líder reporta
`leader:resolve` con `armed` o `failed`, y el servidor calcula el desenlace
(carta 28, timeout, ARMADO o FALLIDO), mueve el reactor y emite `turn:resolved`
con el `outcome` para que todos vean exactamente lo mismo. `host:reset` (solo
host) reinicia mazo y reactor.

### Eventos Socket.io

| Cliente → servidor | Descripción |
| --- | --- |
| `host:create` | Crea sala; responde `roomId`, `hostToken`, `qr`, `url`, `state`. |
| `host:rejoin` | Recupera la pantalla con `{ roomId, hostToken }`. |
| `host:transfer` | `{ targetPlayerId }`; cede host y sale. |
| `host:kickPlayer` | `{ playerId }`; solo en lobby. |
| `host:turnStart` / `host:turnStop` / `host:turnResolve` | Compatibilidad: solo funcionan si el host además es líder. |
| `host:reset` | Reinicio de mazo y reactor; solo host. |
| `player:join` | `{ roomId, name }`; responde `waiting`, `position`, `token`. |
| `player:rejoin` | `{ roomId, token }`; también para jugadores en espera. |
| `player:leave` | Sale voluntariamente (activo o espera). |
| `leader:spin` / `leader:stop` / `leader:resolve` | El líder ejecuta el turno en el servidor (sin relay). |
| `cube:grab` / `cube:move` / `cube:release` | Intenciones de un jugador sobre los cubos mientras gira el reloj. |

| Servidor → cliente | Descripción |
| --- | --- |
| `room:state` | Snapshot con `players`, `waiting`, `leaderId`, `hostPlayerId`. |
| `player:joined` / `player:left` / `waiting:joined` / `waiting:left` | Altas y bajas. |
| `player:promoted` | El esperador pasa a jugador; trae nuevo `playerId` y `state`. |
| `player:kicked` / `player:replaced` | Sesión invalidada / pantalla tomó la identidad. |
| `host:changed` / `host:granted` / `host:revoked` | Cesión de host. |
| `host:disconnected` | El host perdió conexión; espera rejoin. |
| `room:reset` | Reinicio autoritativo de mazo y reactor. |
| `turn:started` / `turn:stopped` / `turn:resolved` | Ciclo de turno con carta, duración, cara y `outcome`. |
| `cube:grabbed` / `cube:moved` / `cube:released` | Posiciones y posesión autoritativas de los cubos, en tiempo real. |
| `game:over` | Mazo agotado (`reason: "deck_empty"`); solo `host:reset` reanuda. |

### Pruebas

```powershell
node --test
```

Incluye **41 tests: 28 unitarios de `Room` y 13 de integración con sockets
reales** (join/cola/promoción, kick, cesión de host, rejoin, autoridad del
líder, timeout, nombre del host, QR inmediato, reinicio solo del host, cubos en
tiempo real, anti-solape, fin de mazo e igualdad de `/` y `/control`). En
PowerShell, usar `node --test` en lugar de `npm test` si la ejecución de scripts
está deshabilitada.

Los 13 cubos (4 verdes, 4 cian, 4 magenta y 1 rojo) usan los símbolos de
`assets/cubos/tira_patrones.svg` y se mueven solo mientras gira el reloj. Un
jugador puede sostener uno a la vez; si suelta sobre otro cubo, el servidor lo
devuelve a su hueco sin avisar, y si se desconecta, su cubo vuelve a la bandeja.
Al parar, los cubos sueltan las manos pero el armado queda visible; al resolver,
vuelven todos a la bandeja.

## Créditos

Un juego de **Thorulf & Nagash** — David Gómez Molina y Pablo Ortiz Morales.
Medellín, Colombia · 2025. Prototipo de mecánicas; las imágenes fueron creadas
con IA y no representan el arte final. Juega con moderación · 18+.
