'use strict';
/** Extrae el ícono real de una app de macOS y lo guarda como PNG en cache/icons. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { run, IS_MAC } = require('./util');

const CACHE_DIR = path.join(__dirname, '..', 'cache', 'icons');
const pending = new Map();
const failed = new Set();

function appDirs() {
  return [
    '/Applications',
    '/Applications/Utilities',
    '/System/Applications',
    '/System/Applications/Utilities',
    path.join(os.homedir(), 'Applications'),
    '/System/Volumes/Preboot/Cryptexes/App/System/Applications',
  ];
}

async function findBundle(name) {
  if (path.isAbsolute(name) && fs.existsSync(name)) return name;
  const file = name.endsWith('.app') ? name : name + '.app';
  const dirs = appDirs().concat(['/System/Library/CoreServices']);
  for (const dir of dirs) {
    const p = path.join(dir, file);
    if (fs.existsSync(p)) return p;
  }
  try {
    const q = `kMDItemContentType == "com.apple.application-bundle" && kMDItemFSName == "${file.replace(/"/g, '')}"`;
    const out = await run('mdfind', [q], { timeout: 5000 });
    const first = out.split('\n').filter(Boolean)[0];
    if (first) return first;
  } catch (e) {}
  return null;
}

async function sipsToPng(src, out) {
  try {
    await run('sips', ['-s', 'format', 'png', '--resampleHeightWidthMax', '192', src, '--out', out], { timeout: 10000 });
    return fs.existsSync(out);
  } catch (e) {
    return false;
  }
}

async function quickLook(bundle, out) {
  let tmp;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'streampad-icon-'));
    await run('qlmanage', ['-t', '-s', '192', '-o', tmp, bundle], { timeout: 10000 });
    const f = fs.readdirSync(tmp).find((x) => x.endsWith('.png'));
    if (f) {
      fs.copyFileSync(path.join(tmp, f), out);
      return true;
    }
  } catch (e) {
  } finally {
    if (tmp) fs.rm(tmp, { recursive: true, force: true }, () => {});
  }
  return false;
}

async function makeIcon(name, out) {
  const bundle = await findBundle(name);
  if (!bundle) return null;
  const res = path.join(bundle, 'Contents', 'Resources');
  let iconFile = '';
  try {
    iconFile = await run('defaults', ['read', path.join(bundle, 'Contents', 'Info'), 'CFBundleIconFile'], { timeout: 4000 });
  } catch (e) {}
  const first = [];
  if (iconFile) first.push(path.join(res, iconFile.endsWith('.icns') ? iconFile : iconFile + '.icns'));
  first.push(path.join(res, 'AppIcon.icns'));
  for (const c of first) if (fs.existsSync(c) && (await sipsToPng(c, out))) return out;
  // Apps modernas guardan el ícono en Assets.car: QuickLook sabe renderizarlo.
  if (await quickLook(bundle, out)) return out;
  try {
    for (const f of fs.readdirSync(res)) {
      if (f.endsWith('.icns') && (await sipsToPng(path.join(res, f), out))) return out;
    }
  } catch (e) {}
  return null;
}

function getIcon(name) {
  if (!IS_MAC || !name) return Promise.resolve(null);
  const hash = crypto.createHash('md5').update(name).digest('hex').slice(0, 16);
  const out = path.join(CACHE_DIR, hash + '.png');
  if (fs.existsSync(out)) return Promise.resolve(out);
  if (failed.has(name)) return Promise.resolve(null);
  if (!pending.has(name)) {
    const p = (async () => {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const r = await makeIcon(name, out);
      if (!r) failed.add(name);
      return r;
    })().finally(() => pending.delete(name));
    pending.set(name, p);
  }
  return pending.get(name);
}

function listApps() {
  const names = new Set();
  for (const dir of appDirs()) {
    try {
      for (const f of fs.readdirSync(dir)) if (f.endsWith('.app')) names.add(f.slice(0, -4));
    } catch (e) {}
  }
  if (IS_MAC) names.add('Finder');
  return Array.from(names).sort((a, b) => a.localeCompare(b, 'es'));
}

module.exports = { getIcon, listApps };
