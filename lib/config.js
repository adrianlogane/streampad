'use strict';
const { IS_MAC } = require('./util');

const DEFAULTS = {
  server: { port: 8787, host: '0.0.0.0', pin: '' },
  client: {
    title: 'CYBERDECK',
    subtitle: 'PAD OS',
    pollSeconds: 5,
    autoRotate: true,
    showSeconds: true,
    hour12: false,
    header: true,
    nav: 'auto',
  },
  theme: {
    style: 'cyberdeck',
    background: '#090b10',
    surface: '#0f131d',
    tile: '#161b26',
    tileActive: '#262a34',
    text: '#dfe2f0',
    muted: '#849495',
    accent: '#00f0ff',
    secondary: '#8b5cf6',
    ok: '#10b981',
    warn: '#f59e0b',
    danger: '#ef4444',
    border: 'rgba(0,240,255,0.14)',
    gap: 10,
    radius: 10,
  },
  claude: {
    dirs: [],
    blockTokenLimit: 0,
    retentionDays: 45,
    refreshSeconds: 15,
    pricing: {},
  },
  weather: { name: '', latitude: null, longitude: null, units: 'celsius', refreshMinutes: 10 },
  media: { apps: ['Spotify', 'Music'] },
  obs: {
    host: '127.0.0.1',
    port: 4455,
    password: '',
    studioModeTarget: 'preview',
    pollSeconds: 1.5,
    panicScene: '',
    meters: true,
  },
};

const SERVER_ACTIONS = ['app', 'url', 'open', 'shell', 'keys', 'text', 'applescript', 'volume', 'media', 'multi', 'obs'];
const OBS_COMMANDS = ['scene', 'transition', 'studiomode', 'stream', 'record', 'recordpause', 'virtualcam',
  'replaybuffer', 'replay', 'mute', 'muteall', 'volume', 'monitor', 'source', 'filter', 'hotkey', 'panic', 'request'];
const CLIENT_ACTIONS = ['page', 'reload', 'profile'];
const TILE_TYPES = ['button', 'clock', 'worldclock', 'claude', 'claudeweek', 'weather', 'system', 'media', 'text',
  'obs', 'obsscenes', 'obsmixer', 'obspreview', 'obsmaster', 'profiles'];

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function merge(def, val) {
  if (!isObj(val)) return clone(def);
  const out = clone(def);
  for (const k of Object.keys(val)) {
    out[k] = isObj(def[k]) && isObj(val[k]) ? merge(def[k], val[k]) : val[k];
  }
  return out;
}

function int(v, min, max, dflt) {
  v = Number(v);
  if (!Number.isFinite(v)) return dflt;
  v = Math.round(v);
  return Math.min(max, Math.max(min, v));
}

function validateAction(a, where) {
  if (!isObj(a)) throw new Error(`${where}: "action" debe ser un objeto`);
  const all = SERVER_ACTIONS.concat(CLIENT_ACTIONS);
  if (all.indexOf(a.type) === -1) {
    throw new Error(`${where}: tipo de acción "${a.type}" no válido. Usa: ${all.join(', ')}`);
  }
  if (a.type === 'obs' && OBS_COMMANDS.indexOf(a.command) === -1) {
    throw new Error(`${where}: comando de OBS "${a.command}" no válido. Usa: ${OBS_COMMANDS.join(', ')}`);
  }
  if (a.type === 'multi') {
    const steps = a.steps || [];
    if (!Array.isArray(steps)) throw new Error(`${where}: "steps" debe ser una lista`);
    steps.forEach((s, i) => validateAction(s, `${where}.steps[${i}]`));
  }
}

/** Valida una página y ubica solos los tiles sin x/y en el primer hueco libre. */
function normalizePage(p, where, idPrefix, warnings) {
  if (!isObj(p)) throw new Error(`${where} debe ser un objeto`);
  const cols = int(p.cols, 1, 24, 4);
  const rows = int(p.rows, 1, 24, 3);
  const occ = [];
  for (let r = 0; r < rows; r++) occ.push(new Array(cols).fill(false));

  const tiles = (Array.isArray(p.tiles) ? p.tiles : []).map((t, ti) => {
    const w = `${where}.tiles[${ti}]`;
    if (!isObj(t) || typeof t.type !== 'string') throw new Error(`${w}: cada tile necesita "type"`);
    if (t.action !== undefined) validateAction(t.action, w);
    if (t.type === 'button' && !t.action) warnings.push(`${w}: botón sin "action"`);
    if (TILE_TYPES.indexOf(t.type) === -1) warnings.push(`${w}: tipo "${t.type}" desconocido`);
    const o = Object.assign({}, t);
    o._id = idPrefix + ti;
    o.w = int(t.w, 1, cols, 1);
    o.h = int(t.h, 1, rows, 1);
    o._fixed = Number.isInteger(t.x) && Number.isInteger(t.y);
    o._where = w;
    return o;
  });

  const fits = (x, y, w, h) => {
    if (x + w > cols || y + h > rows) return false;
    for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) if (occ[r][c]) return false;
    return true;
  };
  const mark = (t) => {
    for (let r = t.y; r < Math.min(rows, t.y + t.h); r++) {
      for (let c = t.x; c < Math.min(cols, t.x + t.w); c++) occ[r][c] = true;
    }
  };

  tiles.forEach((t) => {
    if (!t._fixed) return;
    t.x = int(t.x, 0, cols - 1, 0);
    t.y = int(t.y, 0, rows - 1, 0);
    t.w = Math.min(t.w, cols - t.x);
    t.h = Math.min(t.h, rows - t.y);
    mark(t);
  });

  const out = [];
  tiles.forEach((t) => {
    if (!t._fixed) {
      let placed = false;
      for (let y = 0; y < rows && !placed; y++) {
        for (let x = 0; x < cols && !placed; x++) {
          if (fits(x, y, t.w, t.h)) {
            t.x = x;
            t.y = y;
            mark(t);
            placed = true;
          }
        }
      }
      if (!placed) {
        warnings.push(`${t._where} ("${t.label || t.type}") no cabe en la grilla ${cols}x${rows}; agrega filas/columnas o muévelo a otra página`);
        return;
      }
    }
    delete t._fixed;
    delete t._where;
    out.push(t);
  });

  return { name: String(p.name || 'Página'), icon: p.icon || '', cols, rows, tiles: out };
}

/**
 * Valida y completa la configuración. Admite una lista de páginas ("pages") o
 * varios perfiles ("profiles"), cada uno con sus propias páginas.
 */
function normalizeConfig(raw) {
  if (!isObj(raw)) throw new Error('La configuración debe ser un objeto JSON');
  const hasProfiles = Array.isArray(raw.profiles) && raw.profiles.length;
  if (!hasProfiles && (!Array.isArray(raw.pages) || !raw.pages.length)) {
    throw new Error('Necesitas "pages" (lista de páginas) o "profiles" (lista de perfiles con sus páginas)');
  }
  const cfg = {};
  for (const k of Object.keys(DEFAULTS)) cfg[k] = merge(DEFAULTS[k], raw[k]);
  const warnings = [];

  const rawProfiles = hasProfiles ? raw.profiles : [{ name: 'Principal', pages: raw.pages }];
  cfg.profiles = rawProfiles.map((pr, pri) => {
    const where = hasProfiles ? `profiles[${pri}]` : '';
    if (!isObj(pr)) throw new Error(`${where} debe ser un objeto`);
    if (!Array.isArray(pr.pages) || !pr.pages.length) throw new Error(`${where}: el perfil necesita "pages"`);
    return {
      name: String(pr.name || `Perfil ${pri + 1}`),
      icon: pr.icon || '',
      description: pr.description || '',
      apps: Array.isArray(pr.apps) ? pr.apps.map(String) : [],
      pages: pr.pages.map((p, pi) =>
        normalizePage(p, (where ? where + '.' : '') + `pages[${pi}]`, `${pri}-${pi}-`, warnings)
      ),
    };
  });
  // Todas las páginas de todos los perfiles, para búsquedas.
  cfg.pages = [];
  cfg.profiles.forEach((pr) => pr.pages.forEach((p) => cfg.pages.push(p)));

  if (raw.panic !== undefined && raw.panic !== null && raw.panic !== false) {
    if (!isObj(raw.panic) || !raw.panic.action) throw new Error('"panic" necesita { "action": {…} }');
    validateAction(raw.panic.action, 'panic');
    cfg.panic = {
      label: raw.panic.label || 'PANIC',
      confirm: raw.panic.confirm === undefined ? true : raw.panic.confirm,
      action: raw.panic.action,
    };
  }

  return { cfg, warnings };
}

/** Lo que ve el iPad: sin PIN, sin comandos, sin rutas. */
function clientConfig(cfg) {
  const client = Object.assign({}, cfg.client);
  if (usesObs(cfg)) {
    client.pollSeconds = Math.min(Number(client.pollSeconds) || 5, Number(cfg.obs.pollSeconds) || 1.5);
  }
  return {
    client,
    theme: cfg.theme,
    obs: usesObs(cfg),
    meters: usesObs(cfg) && obsWantsMeters(cfg),
    panic: cfg.panic ? { label: cfg.panic.label, confirm: cfg.panic.confirm } : null,
    profiles: cfg.profiles.map((pr) => ({
      name: pr.name,
      icon: pr.icon,
      description: pr.description,
      apps: pr.apps,
      pages: pr.pages.map((p) => ({
        name: p.name,
        icon: p.icon,
        cols: p.cols,
        rows: p.rows,
        tiles: p.tiles.map(publicTile),
      })),
    })),
  };
}

function publicTile(t) {
  const o = {};
  for (const k of Object.keys(t)) if (k !== 'action') o[k] = t[k];
  const a = t.action;
  if (a) {
    if (a.type === 'page') o.action = { type: 'page', page: a.page };
    else if (a.type === 'profile') o.action = { type: 'profile', profile: a.profile };
    else if (a.type === 'obs') o.action = { type: 'obs', command: a.command };
    else o.action = { type: a.type };
    if (!o.icon && a.type === 'app' && a.app && IS_MAC) o.icon = 'app:' + a.app;
  }
  return o;
}

function usedTypes(cfg) {
  const s = new Set();
  cfg.pages.forEach((p) => p.tiles.forEach((t) => s.add(t.type)));
  return s;
}

function actionUsesObs(a) {
  if (!a) return false;
  if (a.type === 'obs') return true;
  return a.type === 'multi' && Array.isArray(a.steps) && a.steps.some(actionUsesObs);
}

function usesObs(cfg) {
  return !!(
    (cfg.panic && actionUsesObs(cfg.panic.action)) ||
    cfg.pages.some((p) => p.tiles.some((t) => /^obs/.test(t.type) || actionUsesObs(t.action)))
  );
}

/** ¿Hace falta suscribirse a los niveles de audio en vivo de OBS? */
function obsWantsMeters(cfg) {
  if (cfg.obs.meters === false) return false;
  if (cfg.client.header !== false && cfg.theme.style !== 'classic') return true;
  return cfg.pages.some((p) => p.tiles.some((t) => t.type === 'obsmaster' || (t.type === 'obsmixer' && t.meters !== false)));
}

function findTile(cfg, id) {
  if (id === 'panic') return cfg.panic ? { _id: 'panic', label: cfg.panic.label, action: cfg.panic.action } : null;
  for (const p of cfg.pages) for (const t of p.tiles) if (t._id === id) return t;
  return null;
}

function worldZones(cfg) {
  const s = new Set();
  cfg.pages.forEach((p) =>
    p.tiles.forEach((t) => {
      if (t.type === 'worldclock' && Array.isArray(t.zones)) {
        t.zones.forEach((z) => z && z.tz && s.add(String(z.tz)));
      }
      if (t.type === 'clock' && t.tz) s.add(String(t.tz));
    })
  );
  return Array.from(s);
}

module.exports = {
  DEFAULTS, normalizeConfig, clientConfig, usedTypes, usesObs, obsWantsMeters, findTile, worldZones,
  TILE_TYPES, OBS_COMMANDS,
};
