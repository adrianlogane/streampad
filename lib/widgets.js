'use strict';
/** Datos para los widgets: sistema, clima (Open-Meteo, sin API key), reproductor y zonas horarias. */
const os = require('os');
const fs = require('fs');
const https = require('https');
const { run, osascript, escAS, IS_MAC, log } = require('./util');

// ---------------- Sistema ----------------
let prevCpu = null;
let cpuPct = null;
let cpuTimer = null;

function sampleCpu() {
  let idle = 0;
  let total = 0;
  os.cpus().forEach((c) => {
    for (const k of Object.keys(c.times)) total += c.times[k];
    idle += c.times.idle;
  });
  if (prevCpu) {
    const dt = total - prevCpu.total;
    const di = idle - prevCpu.idle;
    cpuPct = dt > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 - di / dt)))) : cpuPct;
  }
  prevCpu = { idle, total };
}

function ensureCpuSampler() {
  if (cpuTimer) return;
  sampleCpu();
  cpuTimer = setInterval(sampleCpu, 2500);
  cpuTimer.unref();
}

async function memInfo() {
  const total = os.totalmem();
  let used = total - os.freemem();
  try {
    if (IS_MAC) {
      // os.freemem() en macOS no cuenta la caché; vm_stat da algo parecido al Monitor de Actividad.
      const out = await run('vm_stat', [], { timeout: 3000 });
      const ps = Number((out.match(/page size of (\d+)/) || [])[1]) || 4096;
      const g = (name) => Number((out.match(new RegExp(name + ':\\s+(\\d+)')) || [])[1]) || 0;
      used = (g('Pages active') + g('Pages wired down') + g('Pages occupied by compressor')) * ps;
    } else if (process.platform === 'linux') {
      const txt = fs.readFileSync('/proc/meminfo', 'utf8');
      const avail = Number((txt.match(/MemAvailable:\s+(\d+)/) || [])[1]);
      if (avail) used = total - avail * 1024;
    }
  } catch (e) {}
  used = Math.max(0, Math.min(total, used));
  return { total, used, pct: Math.round((used / total) * 100) };
}

let battCache = null;
let battAt = 0;
async function battery() {
  if (!IS_MAC) return null;
  if (Date.now() - battAt < 30000) return battCache;
  battAt = Date.now();
  try {
    const out = await run('pmset', ['-g', 'batt'], { timeout: 3000 });
    const m = out.match(/(\d+)%;\s*([^;]+);\s*([^\n]*)/);
    if (!m) {
      battCache = null;
    } else {
      const st = m[2].trim().toLowerCase();
      const rem = (m[3].match(/(\d+:\d+) remaining/) || [])[1] || null;
      battCache = {
        pct: Number(m[1]),
        charging: st === 'charging' || st === 'finishing charge',
        plugged: /AC Power/.test(out) || st === 'charged' || st === 'charging',
        remaining: rem,
      };
    }
  } catch (e) {
    battCache = null;
  }
  return battCache;
}

let sysCache = null;
let sysAt = 0;
async function system() {
  ensureCpuSampler();
  if (sysCache && Date.now() - sysAt < 3000) return sysCache;
  const [mem, batt] = await Promise.all([memInfo(), battery()]);
  sysCache = {
    cpu: cpuPct,
    load: Math.round(os.loadavg()[0] * 100) / 100,
    cores: os.cpus().length,
    mem,
    battery: batt,
    host: os.hostname().replace(/\.local$/, ''),
    uptime: Math.round(os.uptime()),
  };
  sysAt = Date.now();
  return sysCache;
}

// ---------------- Clima ----------------
const WMO = {
  0: ['Despejado', '☀️'], 1: ['Mayormente despejado', '☀️'], 2: ['Parcialmente nublado', '⛅'],
  3: ['Nublado', '☁️'], 45: ['Niebla', '☁️'], 48: ['Niebla con escarcha', '☁️'],
  51: ['Llovizna débil', '☔'], 53: ['Llovizna', '☔'], 55: ['Llovizna intensa', '☔'],
  56: ['Llovizna helada', '☔'], 57: ['Llovizna helada', '☔'],
  61: ['Lluvia débil', '☔'], 63: ['Lluvia', '☔'], 65: ['Lluvia intensa', '☔'],
  66: ['Lluvia helada', '☔'], 67: ['Lluvia helada', '☔'],
  71: ['Nieve débil', '❄️'], 73: ['Nieve', '❄️'], 75: ['Nieve intensa', '❄️'], 77: ['Granizo fino', '❄️'],
  80: ['Chubascos', '☔'], 81: ['Chubascos', '☔'], 82: ['Chubascos fuertes', '☔'],
  85: ['Chubascos de nieve', '❄️'], 86: ['Chubascos de nieve', '❄️'],
  95: ['Tormenta', '⚡'], 96: ['Tormenta con granizo', '⚡'], 99: ['Tormenta con granizo', '⚡'],
};

function wmo(code, isDay) {
  const w = WMO[code] || ['—', '☁️'];
  if (isDay === 0 && (code === 0 || code === 1)) return [w[0], '🌙'];
  return w;
}

function getJson(url, timeout) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'StreamPad/1.0' }, timeout: timeout || 8000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('tiempo de espera agotado')));
    req.on('error', reject);
  });
}

async function fetchWeather(cfg) {
  const unit = cfg.units === 'fahrenheit' ? '&temperature_unit=fahrenheit' : '';
  const url =
    'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(cfg.latitude) +
    '&longitude=' + encodeURIComponent(cfg.longitude) +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&timezone=auto&forecast_days=4' + unit;
  const j = await getJson(url);
  const c = j.current || {};
  const d = j.daily || {};
  const [text, icon] = wmo(c.weather_code, c.is_day);
  const r = Math.round;
  return {
    name: cfg.name || '',
    temp: r(c.temperature_2m),
    feels: r(c.apparent_temperature),
    humidity: r(c.relative_humidity_2m),
    wind: r(c.wind_speed_10m),
    code: c.weather_code,
    text,
    icon,
    daily: (d.time || []).map((date, i) => ({
      date,
      wd: new Date(date + 'T12:00:00Z').getUTCDay(),
      max: r(d.temperature_2m_max[i]),
      min: r(d.temperature_2m_min[i]),
      rain: d.precipitation_probability_max ? d.precipitation_probability_max[i] : null,
      icon: wmo(d.weather_code[i], 1)[1],
      text: wmo(d.weather_code[i], 1)[0],
    })),
    updated: Date.now(),
  };
}

let wCache = null;
let wAt = 0;
let wKey = '';
let wPending = null;

async function weather(cfg) {
  if (cfg.latitude == null || cfg.longitude == null || cfg.latitude === '' || cfg.longitude === '') {
    return { error: 'Configura weather.latitude y weather.longitude' };
  }
  const key = cfg.latitude + ',' + cfg.longitude + ',' + cfg.units;
  const ttl = Math.max(2, Number(cfg.refreshMinutes) || 10) * 60000;
  const fresh = wCache && wKey === key && Date.now() - wAt < ttl;
  if (fresh) return wCache;
  if (!wPending) {
    wPending = fetchWeather(cfg)
      .then((d) => {
        wCache = d;
        wKey = key;
        wAt = Date.now();
      })
      .catch((e) => {
        log('Clima no disponible: ' + e.message);
        wAt = Date.now() - ttl + 60000; // reintenta en 1 minuto
        if (wCache && wKey === key) wCache.stale = true;
        else {
          wCache = { error: 'Clima no disponible (' + e.message + ')' };
          wKey = key;
        }
      })
      .finally(() => {
        wPending = null;
      });
  }
  // Si ya hay datos del mismo lugar, no hacemos esperar al iPad.
  if (wCache && wKey === key) return wCache;
  await wPending;
  return wCache;
}

// ---------------- Reproductor (Spotify / Música) ----------------
let mCache = null;
let mAt = 0;
let mPending = null;

function normState(raw) {
  raw = String(raw || '');
  // Algunas versiones devuelven el código crudo: kPSP = playing, kPSp = paused, kPSS = stopped
  if (raw.indexOf('kPSP') !== -1) return 'playing';
  if (raw.indexOf('kPSp') !== -1) return 'paused';
  if (raw.indexOf('kPSS') !== -1) return 'stopped';
  return raw.toLowerCase();
}

async function readMedia(cfg) {
  const apps = (cfg && cfg.apps) || ['Spotify', 'Music'];
  for (const app of apps) {
    const running = await osascript(`application "${escAS(app)}" is running`, 4000).catch(() => 'false');
    if (running !== 'true') continue;
    const script =
      `tell application "${escAS(app)}"\n` +
      'set st to (player state as string)\n' +
      'if st is "stopped" then return st\n' +
      'return st & "||" & (name of current track) & "||" & (artist of current track)\n' +
      'end tell';
    const out = await osascript(script, 5000);
    const parts = out.split('||');
    return { app, state: normState(parts[0]), title: parts[1] || '', artist: parts[2] || '' };
  }
  return { app: null, state: 'off' };
}

async function media(cfg) {
  if (!IS_MAC) return { state: 'off', error: 'Solo disponible en macOS' };
  if (mCache && Date.now() - mAt < 2500) return mCache;
  if (!mPending) {
    mPending = readMedia(cfg)
      .then((r) => (mCache = r))
      .catch((e) => (mCache = { state: 'off', error: e.message }))
      .finally(() => {
        mAt = Date.now();
        mPending = null;
      });
  }
  await mPending;
  return mCache;
}

// ---------------- Zonas horarias ----------------
function tzOffset(tz, date) {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const p = {};
    dtf.formatToParts(date).forEach((x) => (p[x.type] = x.value));
    const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return Math.round((asUTC - Math.floor(date.getTime() / 1000) * 1000) / 60000);
  } catch (e) {
    return null;
  }
}

function zones(list) {
  const now = new Date();
  const out = {};
  list.forEach((tz) => (out[tz] = tzOffset(tz, now)));
  return out;
}

module.exports = { system, weather, media, zones };
