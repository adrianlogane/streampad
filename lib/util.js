'use strict';
const { execFile } = require('child_process');
const os = require('os');
const path = require('path');

const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

/** Ejecuta un programa sin pasar por la shell. Devuelve stdout recortado. */
function run(cmd, args, opts) {
  opts = Object.assign({ timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, opts || {});
  return new Promise((resolve, reject) => {
    execFile(cmd, args || [], opts, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr && String(stderr).trim()) || err.message;
        const e = new Error(msg);
        e.code = err.code;
        return reject(e);
      }
      resolve(String(stdout || '').trim());
    });
  });
}

/** Traduce los errores de permisos de macOS a instrucciones claras. */
function friendlyAppleError(e, script) {
  const msg = String(e.message || '');
  const m = /application "([^"]+)"/.exec(script);
  const target = m ? m[1] : 'la app';
  const host = 'la app desde donde corre StreamPad (Terminal, iTerm, VS Code o node si usas el autoarranque)';
  if (/-1743/.test(msg)) {
    return new Error(
      `macOS no dio permiso para controlar ${target}. Ve a Ajustes del Sistema → Privacidad y seguridad → ` +
        `Automatización, busca ${host} y activa ${target}. Si no aparece, ejecuta en la Terminal: ` +
        'tccutil reset AppleEvents  y vuelve a intentar (macOS preguntará de nuevo).'
    );
  }
  if (/-1719|-25211|not allowed to send keystrokes|no tiene permiso para enviar pulsaciones|assistive access/i.test(msg)) {
    return new Error(
      'macOS no dio permiso para enviar teclas. Ve a Ajustes del Sistema → Privacidad y seguridad → ' +
        `Accesibilidad y activa ${host}. Luego reinicia StreamPad.`
    );
  }
  return e;
}

function osascript(script, timeout) {
  return run('osascript', ['-e', script], { timeout: timeout || 10000 }).catch((e) => {
    throw friendlyAppleError(e, script);
  });
}

/** Escapa un texto para usarlo dentro de comillas en AppleScript. */
function escAS(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function expandHome(p) {
  if (!p) return p;
  p = String(p);
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

function log(...args) {
  const d = new Date();
  console.log(`[${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}]`, ...args);
}

module.exports = { IS_MAC, IS_WIN, run, osascript, escAS, expandHome, sleep, log };
