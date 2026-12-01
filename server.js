#!/usr/bin/env node
'use strict';
/**
 * StreamPad — servidor local sin dependencias.
 * Sirve el panel a iPads/teléfonos de tu red y ejecuta las acciones en este computador.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');
const { log, IS_MAC, osascript } = require('./lib/util');
const { normalizeConfig, clientConfig, usedTypes, usesObs, obsWantsMeters, findTile, worldZones } = require('./lib/config');
const obs = require('./lib/obs');
const usage = require('./lib/usage');
const actions = require('./lib/actions');
const widgets = require('./lib/widgets');
const icons = require('./lib/icons');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const EDITOR_HTML = path.join(ROOT, 'editor', 'editor.html');
const CONFIG_PATH = process.env.STREAMPAD_CONFIG
  ? path.resolve(process.env.STREAMPAD_CONFIG)
  : path.join(ROOT, 'config.json');
const EXAMPLE_PATH = path.join(ROOT, 'config.example.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

let config = null;
let configVersion = 0;
let configError = null;
let configWarnings = [];
let lastLoadedText = null;
let usageTimer = null;
let port = 8787;
let activeProfile = 0;
let frontApp = '';
let frontTimer = null;
const STATE_FILE = path.join(ROOT, 'cache', 'state.json');

function loadPersisted() {
  try {
    const j = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    activeProfile = Number(j.activeProfile) || 0;
  } catch (e) {}
}
function savePersisted() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ activeProfile }));
  } catch (e) {}
}
function setProfile(i, why) {
  i = Math.max(0, Math.min(config.profiles.length - 1, Number(i) || 0));
  if (i === activeProfile) return;
  activeProfile = i;
  savePersisted();
  log(`Perfil: ${config.profiles[i].name}${why ? ' (' + why + ')' : ''}`);
}

/** Cambio automático de perfil según la app que está al frente en el Mac. */
function updateFrontWatcher() {
  const rules = config.profiles.some((p) => p.apps.length);
  if (!rules || !IS_MAC) {
    clearInterval(frontTimer);
    frontTimer = null;
    return;
  }
  if (frontTimer) return;
  let busy = false;
  frontTimer = setInterval(() => {
    if (busy) return;
    busy = true;
    osascript('tell application "System Events" to get name of first application process whose frontmost is true', 3000)
      .then((name) => {
        if (!name || name === frontApp) return;
        frontApp = name;
        const low = name.toLowerCase();
        const idx = config.profiles.findIndex((p) => p.apps.some((a) => low.indexOf(String(a).toLowerCase()) !== -1));
        if (idx !== -1) setProfile(idx, 'app al frente: ' + name);
      })
      .catch(() => {})
      .finally(() => (busy = false));
  }, 2000);
}

// ---------------- Configuración ----------------
function readConfigText() {
  if (!fs.existsSync(CONFIG_PATH)) {
    fs.copyFileSync(EXAMPLE_PATH, CONFIG_PATH);
    log('Se creó config.json a partir de config.example.json. Edítalo a tu gusto.');
  }
  return fs.readFileSync(CONFIG_PATH, 'utf8');
}

function parseConfig(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error('JSON inválido — ' + e.message);
  }
  return normalizeConfig(raw);
}

function loadConfig(reason) {
  let text;
  try {
    text = readConfigText();
    if (reason && text === lastLoadedText) return; // sin cambios reales
    const { cfg, warnings } = parseConfig(text);
    config = cfg;
    configWarnings = warnings;
    configError = null;
    configVersion = Date.now();
    lastLoadedText = text;
    if (reason) log('Configuración ' + reason);
    warnings.forEach((w) => log('Aviso: ' + w));
    onConfigChanged();
  } catch (e) {
    lastLoadedText = text;
    configError = 'config.json: ' + e.message;
    log('Error en ' + configError + (config ? ' — se mantiene la configuración anterior' : ''));
    if (!config) {
      config = parseConfig(fs.readFileSync(EXAMPLE_PATH, 'utf8')).cfg;
      configVersion = Date.now();
      log('Usando config.example.json mientras corriges el error.');
      onConfigChanged();
    }
  }
}

function onConfigChanged() {
  obs.configure(config.obs, usesObs(config), obsWantsMeters(config));
  if (activeProfile >= config.profiles.length) activeProfile = 0;
  updateFrontWatcher();
  const types = usedTypes(config);
  if (usageTimer) clearInterval(usageTimer);
  usageTimer = null;
  if (types.has('claude') || types.has('claudeweek')) {
    const tick = () => {
      try {
        usage.refresh(config.claude);
      } catch (e) {
        log('Error leyendo el uso de Claude: ' + e.message);
      }
    };
    setImmediate(tick);
    usageTimer = setInterval(tick, Math.max(5, Number(config.claude.refreshSeconds) || 15) * 1000);
  }
}

// ---------------- Estado para los widgets ----------------
async function buildState() {
  const types = usedTypes(config);
  const st = { version: configVersion, error: configError, profile: activeProfile, frontApp };
  const jobs = [];
  if (types.has('claude') || types.has('claudeweek')) st.claude = usage.getSummary();
  if (types.has('system')) jobs.push(widgets.system().then((v) => (st.system = v)));
  if (types.has('weather')) jobs.push(widgets.weather(config.weather).then((v) => (st.weather = v)));
  if (types.has('media')) jobs.push(widgets.media(config.media).then((v) => (st.media = v)));
  if (usesObs(config)) {
    st.obs = obs.publicState();
    st.buttons = {};
    config.pages.forEach((p) =>
      p.tiles.forEach((t) => {
        if (t.action && t.action.type === 'obs') st.buttons[t._id] = obs.buttonState(t.action);
      })
    );
  }
  const tzs = worldZones(config);
  if (tzs.length) st.zones = widgets.zones(tzs);
  await Promise.all(jobs.map((j) => j.catch((e) => log('Widget: ' + e.message))));
  st.now = Date.now();
  st.tzOffset = -new Date().getTimezoneOffset();
  return st;
}

// ---------------- HTTP ----------------
function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

function isLocalHost(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function authorized(req, u) {
  const pin = config.server.pin;
  if (!pin || isLocal(req)) return true;
  const given = req.headers['x-pin'] || u.searchParams.get('pin') || '';
  return String(given) === String(pin);
}

/** Bloquea peticiones de otras páginas web (CSRF) y de dominios que apunten a localhost. */
function safePost(req) {
  if (req.headers['x-streampad'] !== '1') return false;
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) return false;
    } catch (e) {
      return false;
    }
  }
  return true;
}

function send(res, code, body, type, extra) {
  res.writeHead(
    code,
    Object.assign({ 'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) }, extra || {})
  );
  res.end(body);
}
const sendJson = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8');
const sendText = (res, code, txt) => send(res, code, txt, 'text/plain; charset=utf-8');

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > (limit || 1024 * 1024)) {
        reject(new Error('Cuerpo demasiado grande'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const txt = await readBody(req);
  try {
    return JSON.parse(txt || '{}');
  } catch (e) {
    return {};
  }
}

function serveFile(res, file, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendText(res, 404, 'No encontrado');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache || 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

function serveStatic(res, pathname) {
  if (pathname === '/') pathname = '/index.html';
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch (e) {
    return sendText(res, 400, 'Ruta inválida');
  }
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return sendText(res, 403, 'Prohibido');
  serveFile(res, file, rel.startsWith('/fonts/') ? 'public, max-age=2592000' : 'no-cache');
}

function lanUrls() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const a of ifs[name] || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.push(`http://${a.address}:${port}`);
    }
  }
  return out;
}

async function handle(req, res) {
  const u = new URL(req.url, 'http://streampad.local');
  const p = u.pathname;

  if (p === '/api/ping') return sendJson(res, 200, { ok: true });

  if (p === '/api/config' && req.method === 'GET') {
    if (!authorized(req, u)) return sendJson(res, 401, { error: 'PIN requerido' });
    return sendJson(res, 200, { version: configVersion, config: clientConfig(config), error: configError, profile: activeProfile });
  }

  if (p === '/api/state') {
    if (!authorized(req, u)) return sendJson(res, 401, { error: 'PIN requerido' });
    return sendJson(res, 200, await buildState());
  }

  if (p === '/api/action') {
    if (req.method !== 'POST' || !safePost(req)) return sendJson(res, 403, { ok: false, error: 'Petición no permitida' });
    if (!authorized(req, u)) return sendJson(res, 401, { ok: false, error: 'PIN requerido' });
    const body = await readJson(req);
    const id = String(body.id || '');
    let action;
    let label = id;
    if (id.startsWith('media:')) {
      action = { type: 'media', command: id.slice(6) };
    } else if (id === 'obs') {
      // Acciones de los widgets de OBS (escenas, mezclador): solo un conjunto acotado.
      const o = body.obs || {};
      const allowed = { scene: 1, transition: 1, mute: 1, volume: 1, muteall: 1, monitor: 1, filter: 1 };
      if (!allowed[o.command]) return sendJson(res, 400, { ok: false, error: 'Comando de OBS no permitido' });
      const str = (v) => (v != null ? String(v) : undefined);
      action = {
        type: 'obs',
        command: o.command,
        scene: str(o.scene),
        input: str(o.input),
        source: str(o.source),
        filter: str(o.filter),
        mute: o.command === 'muteall' && o.mute !== undefined ? !!o.mute : undefined,
      };
      if (o.command === 'volume') {
        if (o.set !== undefined && o.set !== null) action.set = Math.max(-100, Math.min(26, Number(o.set) || 0));
        else action.change = Math.max(-10, Math.min(10, Number(o.change) || 0));
      }
      label = 'OBS ' + o.command + (o.scene ? ' ' + o.scene : o.input ? ' ' + o.input : '');
    } else {
      if (body.version !== configVersion) return sendJson(res, 409, { ok: false, error: 'La configuración cambió' });
      const tile = findTile(config, id);
      if (!tile || !tile.action) return sendJson(res, 404, { ok: false, error: 'Botón no encontrado' });
      action = tile.action;
      label = tile.label || tile.action.app || id;
    }
    try {
      const message = await actions.execute(action, config);
      if (!(id === 'obs' && action.command === 'volume')) log(`▶ ${label} (${action.type})`);
      return sendJson(res, 200, { ok: true, type: action.type, message: String(message || 'Listo') });
    } catch (e) {
      log(`✖ ${label}: ${e.message}`);
      return sendJson(res, 500, { ok: false, type: action.type, error: e.message });
    }
  }

  if (p === '/api/profile') {
    if (req.method !== 'POST' || !safePost(req)) return sendJson(res, 403, { ok: false, error: 'Petición no permitida' });
    if (!authorized(req, u)) return sendJson(res, 401, { ok: false, error: 'PIN requerido' });
    const body = await readJson(req);
    setProfile(body.index, 'elegido en el pad');
    return sendJson(res, 200, { ok: true, profile: activeProfile });
  }

  if (p === '/api/obs/levels') {
    if (!authorized(req, u)) return sendJson(res, 401, { error: 'PIN requerido' });
    return sendJson(res, 200, obs.levelSnapshot());
  }

  if (p === '/api/obs/shot') {
    if (!authorized(req, u)) return sendText(res, 401, 'PIN requerido');
    const source = u.searchParams.get('source') || obs.state.program;
    if (!source || !obs.state.connected) return sendText(res, 503, 'OBS no conectado');
    try {
      const buf = await obs.screenshot(source, u.searchParams.get('w'));
      return send(res, 200, buf, 'image/jpeg');
    } catch (e) {
      return sendText(res, 404, e.message);
    }
  }

  if (p === '/icon') {
    const file = await icons.getIcon(u.searchParams.get('app') || '');
    if (!file) return sendText(res, 404, 'Sin ícono');
    return serveFile(res, file, 'public, max-age=604800');
  }

  // ----- Editor: solo desde este computador -----
  if (p === '/editor' || p.startsWith('/api/editor/')) {
    if (!isLocal(req) || !isLocalHost(req)) {
      return sendText(res, 403, `El editor solo se abre desde este computador: http://localhost:${port}/editor`);
    }
    if (p === '/editor') return serveFile(res, EDITOR_HTML);
    if (p === '/api/editor/config' && req.method === 'GET') {
      return sendJson(res, 200, {
        text: fs.readFileSync(CONFIG_PATH, 'utf8'),
        path: CONFIG_PATH,
        error: configError,
        warnings: configWarnings,
      });
    }
    if (p === '/api/editor/config' && req.method === 'POST') {
      if (!safePost(req)) return sendJson(res, 403, { ok: false, error: 'Petición no permitida' });
      const body = await readJson(req);
      const text = String(body.text || '');
      let result;
      try {
        result = parseConfig(text);
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
      fs.writeFileSync(CONFIG_PATH, text.endsWith('\n') ? text : text + '\n');
      loadConfig('guardada desde el editor');
      return sendJson(res, 200, { ok: true, warnings: result.warnings });
    }
    if (p === '/api/editor/obs') {
      if (!obs.state.connected && !obs.wanted) {
        obs.configure(config.obs, true); // conecta temporalmente para listar escenas
        await new Promise((r) => setTimeout(r, 1200));
      }
      const st = obs.publicState();
      return sendJson(res, 200, {
        connected: st.connected,
        error: st.error,
        scenes: st.scenes,
        inputs: st.inputs.map((i) => i.name),
      });
    }
    if (p === '/api/editor/info') {
      return sendJson(res, 200, {
        urls: lanUrls(),
        port,
        mac: IS_MAC,
        apps: icons.listApps(),
        configPath: CONFIG_PATH,
      });
    }
    return sendText(res, 404, 'No encontrado');
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Método no permitido');
  return serveStatic(res, p);
}

// ---------------- Arranque ----------------
loadPersisted();
loadConfig();
port = Number(process.env.PORT) || Number(config.server.port) || 8787;
const host = process.env.HOST || config.server.host || '0.0.0.0';

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    log('Error: ' + (e.stack || e.message));
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: e.message });
    else res.end();
  });
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    log(`El puerto ${port} ya está en uso. Cambia "server.port" en config.json o arranca con PORT=8788.`);
    process.exit(1);
  }
  throw e;
});

server.listen(port, host, () => {
  const urls = lanUrls();
  console.log('');
  console.log('  ┌─────────────────────────────────────────────┐');
  console.log('  │  StreamPad listo                            │');
  console.log('  └─────────────────────────────────────────────┘');
  console.log(`  En este computador:  http://localhost:${port}`);
  urls.forEach((x) => console.log(`  En tu red (iPad):    ${x}`));
  console.log(`  Editor de config:    http://localhost:${port}/editor`);
  if (!config.server.pin) console.log('  Consejo: define "server.pin" en config.json para proteger tus acciones.');
  console.log('');
});

fs.watchFile(CONFIG_PATH, { interval: 1000 }, (cur, prev) => {
  if (cur.mtimeMs !== prev.mtimeMs) loadConfig('recargada');
});

const shutdown = () => {
  log('Cerrando StreamPad…');
  server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
