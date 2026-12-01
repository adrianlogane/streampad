'use strict';
/**
 * Lee el uso de tokens desde los registros locales de Claude Code
 * (~/.claude/projects/**.jsonl). Lectura incremental: solo procesa lo nuevo
 * de cada archivo, así que refrescar cada pocos segundos es barato.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { expandHome } = require('./util');

const HOUR = 3600 * 1000;
const BLOCK_MS = 5 * HOUR;
const DAY = 24 * HOUR;
const CHUNK = 8 * 1024 * 1024;

const files = new Map(); // ruta -> { size, mtimeMs, offset, ino, entries }
let merged = [];
let dirty = true;
let summary = null;
let lastKey = '';

function defaultDirs() {
  const dirs = [];
  if (process.env.CLAUDE_CONFIG_DIR) {
    process.env.CLAUDE_CONFIG_DIR.split(',').forEach((d) => {
      d = d.trim();
      if (d) dirs.push(path.join(expandHome(d), 'projects'));
    });
  }
  dirs.push(path.join(os.homedir(), '.claude', 'projects'));
  dirs.push(path.join(os.homedir(), '.config', 'claude', 'projects'));
  return dirs;
}

function resolveDirs(cfg) {
  const list = Array.isArray(cfg.dirs) && cfg.dirs.length ? cfg.dirs.map(expandHome) : defaultDirs();
  const seen = new Set();
  const out = [];
  for (const d of list) {
    let real;
    try {
      real = fs.realpathSync(d);
      if (!fs.statSync(real).isDirectory()) continue;
    } catch (e) {
      continue;
    }
    if (!seen.has(real)) {
      seen.add(real);
      out.push(real);
    }
  }
  return out;
}

function walk(dir, out, depth) {
  if (depth > 6) return;
  let list;
  try {
    list = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return;
  }
  for (const d of list) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) walk(p, out, depth + 1);
    else if (d.isFile() && d.name.endsWith('.jsonl')) out.push(p);
  }
}

function parseLine(line, out, cutoff) {
  let o;
  try {
    o = JSON.parse(line);
  } catch (e) {
    return;
  }
  const msg = o && o.message;
  if (!msg || !msg.usage || !o.timestamp) return;
  const t = Date.parse(o.timestamp);
  if (!t || t < cutoff) return;
  const model = msg.model || 'desconocido';
  if (model === '<synthetic>') return;
  const u = msg.usage;
  out.push({
    t,
    m: model,
    k: msg.id ? msg.id + ':' + (o.requestId || '') : null,
    i: u.input_tokens || 0,
    o: u.output_tokens || 0,
    cw: u.cache_creation_input_tokens || 0,
    cr: u.cache_read_input_tokens || 0,
  });
}

function parseLines(text, out, cutoff) {
  let start = 0;
  const n = text.length;
  while (start < n) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = n;
    if (end - start > 20) {
      const line = text.slice(start, end);
      if (line.indexOf('"usage"') !== -1) parseLine(line, out, cutoff);
    }
    start = end + 1;
  }
}

function readNew(p, st, cutoff) {
  let f = files.get(p);
  if (f && f.size === st.size && f.mtimeMs === st.mtimeMs) return false;
  if (!f || st.size < f.offset || f.ino !== st.ino) {
    f = { offset: 0, entries: [], ino: st.ino, size: 0, mtimeMs: 0 };
    files.set(p, f);
  }
  let fd;
  try {
    fd = fs.openSync(p, 'r');
    let chunkSize = CHUNK;
    while (f.offset < st.size) {
      const len = Math.min(chunkSize, st.size - f.offset);
      const buf = Buffer.allocUnsafe(len);
      const n = fs.readSync(fd, buf, 0, len, f.offset);
      if (n <= 0) break;
      const nl = buf.lastIndexOf(10, n - 1);
      if (nl === -1) {
        // Línea más larga que el bloque, o última línea aún incompleta.
        if (f.offset + n >= st.size) break;
        chunkSize *= 2;
        continue;
      }
      parseLines(buf.toString('utf8', 0, nl), f.entries, cutoff);
      f.offset += nl + 1;
    }
  } catch (e) {
    // archivo en uso o eliminado: se reintenta en el próximo ciclo
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch (e) {}
    }
  }
  f.size = st.size;
  f.mtimeMs = st.mtimeMs;
  return true;
}

function empty() {
  return { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0, cost: 0, messages: 0 };
}

function tot(e) {
  return e.i + e.o + e.cw + e.cr;
}

function add(acc, e, cost) {
  acc.input += e.i;
  acc.output += e.o;
  acc.cacheWrite += e.cw;
  acc.cacheRead += e.cr;
  acc.total += tot(e);
  acc.cost += cost;
  acc.messages += 1;
}

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

function dayKey(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function shortModel(m) {
  return String(m)
    .replace(/^claude-/, '')
    .replace(/-\d{8}$/, '');
}

/** pricing: { "opus": { input, output, cacheWrite, cacheRead } } en USD por millón de tokens. */
function makeCoster(pricing) {
  const rules = Object.keys(pricing || {})
    .filter((k) => pricing[k] && typeof pricing[k] === 'object')
    .sort((a, b) => b.length - a.length)
    .map((k) => ({ key: k.toLowerCase(), p: pricing[k] }));
  const cache = new Map();
  const find = (model) => {
    if (!cache.has(model)) {
      const ml = model.toLowerCase();
      const r = rules.find((x) => ml.indexOf(x.key) !== -1);
      cache.set(model, r ? r.p : null);
    }
    return cache.get(model);
  };
  return {
    enabled: rules.length > 0,
    cost(e) {
      if (!rules.length) return 0;
      const p = find(e.m);
      if (!p) return 0;
      return (
        (e.i * (p.input || 0) + e.o * (p.output || 0) + e.cw * (p.cacheWrite || 0) + e.cr * (p.cacheRead || 0)) / 1e6
      );
    },
  };
}

function aggregate(list, now, cfg, dirs, fileCount) {
  const coster = makeCoster(cfg.pricing);
  const todayKey = dayKey(now);
  const monthKey = todayKey.slice(0, 7);

  const week = [];
  const dayIndex = {};
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const k = dayKey(d.getTime());
    dayIndex[k] = week.length;
    week.push(Object.assign(empty(), { day: k, wd: d.getDay() }));
  }

  const today = empty();
  const month = empty();
  const models = new Map();
  let block = null;
  let blockMax = 0;
  let lastT = 0;

  for (const e of list) {
    const c = coster.cost(e);
    const k = dayKey(e.t);
    if (k === todayKey) {
      add(today, e, c);
      const sm = shortModel(e.m);
      models.set(sm, (models.get(sm) || 0) + tot(e));
    }
    if (k.slice(0, 7) === monthKey) add(month, e, c);
    const di = dayIndex[k];
    if (di !== undefined) add(week[di], e, c);

    // Bloques de 5 horas (como los límites de uso de Claude): empiezan en la hora
    // en punto del primer mensaje y duran 5 h.
    if (!block || e.t >= block.start + BLOCK_MS) {
      if (block) blockMax = Math.max(blockMax, block.acc.total);
      block = { start: Math.floor(e.t / HOUR) * HOUR, first: e.t, last: e.t, acc: empty() };
    }
    add(block.acc, e, c);
    block.last = e.t;
    lastT = e.t;
  }

  let blockOut = null;
  if (block) {
    const end = block.start + BLOCK_MS;
    if (now < end) {
      const mins = Math.max(1, (now - block.first) / 60000);
      const rate = block.acc.total / mins;
      blockOut = Object.assign(
        {
          active: true,
          start: block.start,
          end,
          rate: Math.round(rate),
          projected: Math.round(block.acc.total + (rate * (end - now)) / 60000),
        },
        block.acc
      );
    } else {
      blockMax = Math.max(blockMax, block.acc.total);
      blockOut = { active: false, lastEnd: end };
    }
  }

  const limit = Number(cfg.blockTokenLimit) || 0;
  const topModels = Array.from(models.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([m, v]) => ({ model: m, total: v }));

  return {
    available: list.length > 0,
    dirs,
    files: fileCount,
    updated: now,
    lastActivity: lastT || null,
    hasPricing: coster.enabled,
    today,
    month,
    week,
    block: blockOut,
    blockLimit: limit || blockMax || 0,
    limitIsAuto: !limit && blockMax > 0,
    models: topModels,
  };
}

function refresh(cfg) {
  const now = Date.now();
  const retention = Math.max(8, Number(cfg.retentionDays) || 45);
  const cutoff = now - retention * DAY;
  const dirs = resolveDirs(cfg);
  const key = dirs.join('|') + '#' + retention;
  if (key !== lastKey) {
    files.clear();
    lastKey = key;
    dirty = true;
  }

  const paths = [];
  dirs.forEach((d) => walk(d, paths, 0));
  const present = new Set(paths);
  for (const p of Array.from(files.keys())) {
    if (!present.has(p)) {
      files.delete(p);
      dirty = true;
    }
  }
  for (const p of paths) {
    let st;
    try {
      st = fs.statSync(p);
    } catch (e) {
      continue;
    }
    if (st.mtimeMs < cutoff) {
      if (files.delete(p)) dirty = true;
      continue;
    }
    if (readNew(p, st, cutoff)) dirty = true;
  }

  if (dirty) {
    const seen = new Set();
    const list = [];
    for (const f of files.values()) {
      for (const e of f.entries) {
        if (e.t < cutoff) continue;
        if (e.k) {
          if (seen.has(e.k)) continue;
          seen.add(e.k);
        }
        list.push(e);
      }
    }
    list.sort((a, b) => a.t - b.t);
    merged = list;
    dirty = false;
  }

  summary = aggregate(merged, now, cfg, dirs, paths.length);
  if (!dirs.length) summary.error = 'No se encontró la carpeta de registros de Claude Code (~/.claude/projects)';
  return summary;
}

function getSummary() {
  return summary || { available: false, loading: true };
}

module.exports = { refresh, getSummary };
