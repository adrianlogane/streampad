# StreamPad

Un "Stream Deck" que corre en tu Mac y se usa desde cualquier iPad o teléfono viejo con navegador.
Muestra el uso de tokens de Claude Code, reloj, clima, sistema y música, controla **OBS Studio** (escenas con
miniaturas, grabar, transmitir, audio) y tiene botones que abren apps, URLs, atajos de teclado, volumen, comandos y más. Todo se configura en un archivo JSON (o con el editor web).

- **Diseño CyberDeck** (basado en tu proyecto de Stitch): HUD superior con LIVE/REC, perfil, bitrate, reloj y PANIC;
  menú lateral con MASTER OUT; teclas con ícono, estado, subtítulo y barra de color; fuentes Space Grotesk, Geist y
  JetBrains Mono e íconos Material Symbols, **todo incluido** (no necesita internet en el iPad).
- **Sin dependencias**: solo Node.js. Nada que instalar con npm.
- **Funciona en dispositivos viejos**: el cliente está escrito en JavaScript ES5 y CSS sin grid, probado para
  Safari de iOS 7 en adelante y Android 4.4+. Usa HTTP simple en tu red local, así que no hay problemas de certificados.
- **Seguro por diseño**: el iPad solo envía el *id* del botón; los comandos viven en tu Mac. El editor solo se abre
  desde el propio Mac y puedes proteger todo con un PIN.

---

## 1. Arrancar

Necesitas Node.js 16 o superior (`node -v`). Si no lo tienes: `brew install node` o https://nodejs.org

```bash
cd streampad          # la carpeta donde descomprimiste el proyecto
./start.sh            # o: npm start   ·   o doble clic en StreamPad.command
```

La primera vez se crea `config.json` (copia de `config.example.json`). La terminal muestra algo así:

```
En este computador:  http://localhost:8787
En tu red (iPad):    http://192.168.1.20:8787
Editor de config:    http://localhost:8787/editor
```

Si macOS pregunta si **node** puede aceptar conexiones entrantes, responde **Permitir**.

## 2. Abrirlo en el iPad o teléfono

1. Conecta el dispositivo a la misma red Wi‑Fi que el Mac.
2. Abre Safari (o Chrome) y entra a la dirección "En tu red", por ejemplo `http://192.168.1.20:8787`.
3. **Compartir → Agregar a pantalla de inicio**. Así se abre a pantalla completa, como una app.
4. En Ajustes → Pantalla y brillo → **Bloqueo automático: Nunca**, para que quede siempre encendido.
   (En iOS también sirve *Acceso guiado* para que nadie salga del panel.)

Trucos:

- Cambia de página con el menú lateral (en horizontal), las pestañas de abajo (en vertical) o deslizando a los lados.
- `http://IP:8787/?page=2` o `?page=Mezclador` abre directo en una página (útil para fijar una página por dispositivo).
- En vertical, las páginas más anchas que altas se giran solas (`client.autoRotate`). Para un teléfono pequeño
  conviene crear una página propia con 2–3 columnas.
- El punto verde arriba a la derecha indica conexión con el Mac; se pone rojo si se pierde y se reconecta solo.

## 3. Permisos de macOS (una sola vez)

| Para…                                   | Ajustes del Sistema → Privacidad y seguridad                            |
|-----------------------------------------|--------------------------------------------------------------------------|
| Atajos de teclado (`keys`) y `text`     | **Accesibilidad** → activa Terminal (o la app desde donde corre node)    |
| Controlar Spotify/Música, System Events | **Automatización** → macOS lo pregunta la primera vez; acepta             |

Si usas el autoarranque (más abajo), el permiso de Accesibilidad hay que dárselo al binario de `node`
(el script te muestra la ruta exacta).

## 4. Configurar

Abre **http://localhost:8787/editor** en el Mac: editor del JSON con vista previa de iPad/iPhone y una lista de tus
apps instaladas (con su ícono) para agregarlas con un clic. Guarda con ⌘S y todos los dispositivos se actualizan solos.

También puedes editar `config.json` con cualquier editor: el servidor detecta los cambios al instante. Si el JSON
tiene un error, se mantiene la configuración anterior y el error aparece en la barra inferior del iPad.

### Perfiles, páginas y grilla

La configuración tiene **perfiles**, y cada perfil tiene sus **páginas** (las que aparecen en el menú lateral):

```json
"profiles": [
  { "name": "Stream principal", "icon": "videocam", "description": "…", "apps": ["OBS"],
    "pages": [ { "name": "Consola", "icon": "grid_view", "cols": 5, "rows": 5, "tiles": [ … ] } ] },
  { "name": "Edición", "icon": "movie_edit", "apps": ["Premiere", "DaVinci Resolve"], "pages": [ … ] }
]
```

- Se cambia de perfil desde el HUD (toca el nombre del perfil), con el widget `profiles` o con un botón
  `{ "type": "profile", "profile": "Edición" }`. El perfil activo se comparte entre todos los dispositivos.
- **Cambio automático**: si un perfil tiene `apps`, cuando una app cuyo nombre contenga ese texto queda al frente en
  el Mac, el pad cambia a ese perfil (por ejemplo, abres Premiere y aparecen los atajos de edición). macOS pedirá
  permiso la primera vez para que la Terminal consulte "System Events".
- Si prefieres no usar perfiles, puedes poner directamente `"pages": [ … ]` en la raíz, como antes.

Cada tile ocupa `w` × `h` celdas en la posición `x`, `y` (desde 0). **Si omites `x`/`y`, el tile se ubica solo**
en el primer hueco libre, de izquierda a derecha y de arriba abajo.

### Widgets

| type          | Qué muestra                                                     | Opciones                                     |
|---------------|-----------------------------------------------------------------|----------------------------------------------|
| `clock`       | Hora grande y fecha                                             | `label`, `seconds`, `showDate`, `tz`         |
| `worldclock`  | Varias zonas horarias                                           | `zones: [{ "label", "tz" }]`                 |
| `claude`      | Tokens de la sesión de 5 h, tiempo para el reinicio, hoy, modelos | `label`                                    |
| `claudeweek`  | Barras de los últimos 7 días y total del mes                    | `metric`: `total` · `output` · `cost`        |
| `weather`     | Clima actual y 3 días (Open‑Meteo, sin API key)                 | usa la sección `weather` de la raíz          |
| `system`      | CPU, memoria, batería, tiempo encendido                         | `label`                                      |
| `media`       | Canción actual de Spotify/Música con controles                  | usa `media.apps`                             |
| `text`        | Texto libre                                                     | `text`, `align`, `fontSize`                  |
| `obs…`        | Escenas, vista en vivo, estado y audio de OBS                   | ver la sección OBS Studio                    |
| `button`      | Botón de acción                                                 | ver abajo                                    |

Todos aceptan `color` y `textColor` para cambiar su fondo y texto.

### Diseño (tema)

`theme.style` es `"cyberdeck"` (por defecto) o `"classic"` (botones centrados, más simple). Los colores del sistema
de diseño están en `theme`: `background`, `surface`, `tile`, `accent` (cian), `secondary` (violeta), `ok`, `warn`,
`danger`, `border`, más `gap` y `radius`.

En `client`: `title`/`subtitle` (marca del menú lateral), `header` (HUD superior), `nav` (`"auto"`: menú lateral en
pantallas anchas y pestañas abajo en angostas; `"side"`, `"bottom"` o `"none"`) y `showSeconds`.

### Botones

```json
{ "type": "button", "label": "VS Code", "icon": "app:Visual Studio Code",
  "action": { "type": "app", "app": "Visual Studio Code" } }
```

- `icon`: el nombre de un **Material Symbol** (`"mic"`, `"videocam"`, `"sensors"`, `"sports_esports"`…; la lista de
  los ~330 incluidos está en `public/fonts/symbols.json`), un emoji (`"🎧"`), `"app:Nombre"` para usar el ícono real
  de una app del Mac, o una imagen que pongas en `public/icons/` (`"logo.png"`). Si la acción es `app` y no pones
  ícono, se usa el de la app automáticamente.
- `sublabel`: texto chico bajo el nombre. `accent`: color de la barra inferior y del ícono. `badge`: etiqueta fija
  arriba a la derecha (por ejemplo `"14 HOY"`).
- `confirm`: `true` o un texto, pide confirmación antes de ejecutar.
- `toast`: `true`/`false`, muestra o no el resultado en un aviso.

### Acciones

| type          | Ejemplo                                                                    |
|---------------|-----------------------------------------------------------------------------|
| `app`         | `{ "type": "app", "app": "Spotify" }` (opcional `args: [...]`)             |
| `url`         | `{ "type": "url", "url": "https://claude.ai" }` (también `spotify:`, `raycast://`…) |
| `open`        | `{ "type": "open", "path": "~/Proyectos", "app": "Visual Studio Code" }`  |
| `keys`        | `{ "type": "keys", "keys": "cmd+shift+4" }` · lista: `["cmd+c", "cmd+v"]` · `"app": "Safari"` la activa antes |
| `text`        | `{ "type": "text", "text": "Hola!", "enter": true }`                       |
| `shell`       | `{ "type": "shell", "command": "open -a Claude && say listo", "cwd": "~" }` |
| `applescript` | `{ "type": "applescript", "script": "display notification \"Hola\"" }`     |
| `volume`      | `{ "type": "volume", "change": 10 }` · `"set": 30` · `"mute": "toggle"`    |
| `media`       | `{ "type": "media", "command": "playpause" }` · `next` · `previous`        |
| `obs`         | `{ "type": "obs", "command": "scene", "scene": "Cámara" }` (ver OBS Studio) |
| `multi`       | `{ "type": "multi", "steps": [ {…}, { …, "wait": 500 } ] }`                |
| `page`        | `{ "type": "page", "page": "Claude" }` · `"next"` · `"prev"` · número      |
| `reload`      | recarga el panel en el dispositivo                                         |

Teclas con nombre para `keys`: `return`, `tab`, `space`, `delete`, `esc`, `left/right/up/down`, `home`, `end`,
`pageup`, `pagedown`, `f1`…`f12`, `plus`, `minus`. Modificadores: `cmd`, `ctrl`, `alt`/`opt`, `shift`.

### Uso de Claude

Los widgets `claude` y `claudeweek` leen los registros locales de **Claude Code** en `~/.claude/projects`
(y `~/.config/claude/projects` o `CLAUDE_CONFIG_DIR` si existen). Solo se lee lo nuevo de cada archivo, así que es liviano.

- **Sesión de 5 h**: tokens del bloque actual, ritmo por minuto y cuándo se reinicia. Los bloques empiezan en la
  hora en punto del primer mensaje y duran 5 horas, como los límites de uso de los planes de Claude.
- La barra compara contra tu **máximo histórico** de un bloque, o contra `claude.blockTokenLimit` si lo defines.
- Los totales incluyen entrada, salida y caché (la lectura de caché suele ser la mayor parte).
- **Costo** (opcional): agrega precios en USD por millón de tokens; se aplica la clave contenida en el nombre del modelo:

```json
"claude": {
  "pricing": {
    "opus":   { "input": 0, "output": 0, "cacheWrite": 0, "cacheRead": 0 },
    "sonnet": { "input": 0, "output": 0, "cacheWrite": 0, "cacheRead": 0 }
  }
}
```

  Completa los valores con los precios vigentes de https://www.anthropic.com/pricing. Si tienes un plan Pro/Max,
  el costo es solo referencial.

> El uso de los chats de claude.ai o de la app de escritorio no queda en archivos locales, por lo que no aparece aquí.

### OBS Studio

StreamPad se conecta a OBS por **obs-websocket**, que viene incluido en OBS 28 o superior.

1. En OBS: **Herramientas → Ajustes del servidor WebSocket → Habilitar servidor WebSocket**. Copia la contraseña
   con "Mostrar información de conexión".
2. En `config.json`:

```json
"obs": { "host": "127.0.0.1", "port": 4455, "password": "tu-contraseña", "studioModeTarget": "preview" }
```

   Si OBS corre en otro computador, pon su IP en `host`.
3. La conexión se abre sola cuando alguna página usa OBS, y se reintenta cada 5 s si OBS está cerrado.

En el editor, **"Crear página OBS completa"** arma una página lista, y **"Leer escenas y audio de OBS"** lista tus
escenas y fuentes reales para agregarlas como botones con un clic.

**Widgets**

| type          | Qué muestra                                                                                     |
|---------------|--------------------------------------------------------------------------------------------------|
| `obsscenes`   | Todas tus escenas, generadas desde OBS, con miniatura en vivo. Tocar una la pone al aire. Marca **PGM** (rojo) y **PVW** (verde) y muestra un botón de **Transición** en Studio Mode. Opciones: `thumbnails` (false para quitar miniaturas), `thumbSeconds`, `columns`, `scenes` (solo estas, en este orden), `exclude` |
| `obspreview`  | Imagen en vivo del programa; en Studio Mode, programa y vista previa. Opciones: `interval` (segundos), `showPreview` |
| `obs`         | **EN VIVO** y **REC** con contador de tiempo, escena actual, CPU, fps y frames perdidos       |
| `obsmixer`    | Mezclador de canales: **faders verticales que se arrastran**, medidor de nivel en vivo, MUTE, monitoreo (🎧), chips para activar los **filtros** de cada fuente y MUTE ALL. En tiles chicos se muestra en filas. Opciones: `inputs: ["Mic/Aux", …]` (cuáles y en qué orden), `style: "faders"` o `"rows"`, `meters: false`, `maxFilters` |
| `obsmaster`   | Medidor MASTER OUT L/R segmentado (aproximado: el pico de las fuentes no silenciadas). `filtersOf: "Mic/Aux"` muestra el estado de los filtros de esa fuente |
| `profiles`    | Tarjetas de perfiles con su descripción, apps de cambio automático y botón ACTIVAR |

**Acciones** (`"type": "obs"`)

| command        | Ejemplo / opciones                                                                |
|----------------|------------------------------------------------------------------------------------|
| `scene`        | `"scene": "Cámara"`. En Studio Mode va a la vista previa (cámbialo con `studioModeTarget: "program"` o `"preview": false`) |
| `transition`   | pasa la vista previa al aire (Studio Mode)                                         |
| `studiomode`   | activa/desactiva Studio Mode                                                       |
| `record`       | grabar/detener · `"mode": "start"` o `"stop"`                                      |
| `recordpause`  | pausa/reanuda la grabación                                                         |
| `stream`       | transmitir/cortar (conviene usar `"confirm": true`)                                |
| `virtualcam`   | cámara virtual                                                                     |
| `replaybuffer` | enciende/apaga el Replay Buffer                                                    |
| `replay`       | guarda los últimos segundos del Replay Buffer                                      |
| `mute`         | `"input": "Mic/Aux"` (alterna) · `"mute": true/false`                              |
| `muteall`      | silencia todas las fuentes de audio · `"mute": false` las activa · `"except": ["Música"]` |
| `monitor`      | monitoreo de una fuente: `"input": "Discord"` (alterna) · `"monitor": "none"`, `"monitor"` o `"both"` |
| `panic`        | silencia todo y cambia a `obs.panicScene` (o `"scene"`)                            |
| `volume`       | `"input": "Mic/Aux", "change": -3` (dB) · `"set": -10`                             |
| `source`       | muestra/oculta una fuente: `"source": "Webcam", "scene": "Cámara"` (sin `scene` usa la escena al aire) |
| `filter`       | activa/desactiva un filtro: `"source": "Mic/Aux", "filter": "Supresión de ruido"`  |
| `hotkey`       | dispara un atajo interno de OBS: `"hotkey": "OBSBasic.Screenshot"`                 |
| `request`      | cualquier petición de obs-websocket: `"requestType": "…", "requestData": {…}`      |

Los botones de OBS **se iluminan según el estado real**: la escena al aire queda con borde rojo y etiqueta PGM,
grabar muestra "● REC", el micrófono silenciado se marca en rojo, y así. Si OBS está cerrado se ven atenuados.
Con `onIcon`, `onLabel` y `onColor` el botón cambia cuando está activo:

```json
{ "type": "button", "label": "Micrófono", "icon": "🎤", "onIcon": "🔇", "onLabel": "Silenciado",
  "action": { "type": "obs", "command": "mute", "input": "Mic/Aux" } }
```

Con `multi` puedes armar escenas compuestas, por ejemplo "Pausa": cambiar a la escena BRB y silenciar el micrófono.

**Botón PANIC** (en el HUD): se configura en la raíz y pide confirmación antes de ejecutarse.

```json
"obs": { "panicScene": "Pausa / BRB" },
"panic": { "label": "PANIC", "confirm": "¿Silenciar todo y pasar a pausa?", "action": { "type": "obs", "command": "panic" } }
```

`panic.action` puede ser cualquier acción (por ejemplo un `multi`). Pon `"panic": null` para quitar el botón.

> Las escenas y fuentes del ejemplo ("Gameplay", "Pausa / BRB", "Mic/Aux") son nombres de muestra: cámbialos por
> los de tu OBS. El editor los lista con "Leer escenas y audio de OBS".

### Clima

```json
"weather": { "name": "Santiago", "latitude": -33.45, "longitude": -70.66, "units": "celsius" }
```

### PIN

```json
"server": { "pin": "4821" }
```

El dispositivo pide el PIN una vez y lo recuerda. Desde el propio Mac no se pide.

## 5. Arrancar solo al iniciar sesión

```bash
bash scripts/autostart.sh install     # instala un LaunchAgent
bash scripts/autostart.sh status
bash scripts/autostart.sh uninstall
```

El registro queda en `logs/streampad.log`.

## 6. Problemas comunes

- **El iPad no carga**: verifica que esté en la misma Wi‑Fi, usa la IP que muestra la terminal (no `localhost`) y
  revisa que el firewall de macOS permita a node. Algunas redes de invitados aíslan los dispositivos entre sí.
- **Los atajos de teclado no hacen nada**: falta el permiso de Accesibilidad (sección 3).
- **OBS "desconectado"**: OBS debe estar abierto con el servidor WebSocket habilitado; revisa puerto y contraseña.
  El motivo exacto aparece en el widget y en la terminal.
- **"Sin datos" en Claude**: aún no hay registros de Claude Code en este Mac, o están en otra carpeta: indícala en
  `claude.dirs`, por ejemplo `["~/.claude/projects"]`.
- **Un botón de app falla**: el nombre debe coincidir con el de la app en /Applications (sin `.app`). El editor
  muestra la lista exacta.
- **Puerto ocupado**: cambia `server.port` o arranca con `PORT=8788 ./start.sh`.

## Estructura

```
server.js            servidor HTTP y API
lib/config.js        validación de config y ubicación automática de tiles
lib/actions.js       acciones (apps, teclas, volumen, shell…)
lib/usage.js         lectura incremental del uso de Claude Code
lib/widgets.js       sistema, clima, reproductor, zonas horarias
lib/icons.js         íconos reales de las apps de macOS (cache/icons)
lib/obs.js           conexión con OBS (obs-websocket v5): estado, eventos y acciones
lib/ws.js            cliente WebSocket mínimo, sin dependencias
public/              cliente para iPad/teléfono (ES5)
public/fonts/        fuentes e íconos incluidos (licencias OFL y Apache 2.0 en la misma carpeta)
editor/editor.html   editor web (solo localhost)
```
