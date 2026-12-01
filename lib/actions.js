'use strict';
/**
 * Acciones que el iPad puede disparar. El cliente solo envía el id del botón;
 * el comando real vive en config.json en este computador.
 */
const os = require('os');
const { spawn } = require('child_process');
const { run, osascript, escAS, expandHome, sleep, IS_MAC, IS_WIN } = require('./util');
const obs = require('./obs');

const KEY_CODES = {
  return: 36, enter: 36, tab: 48, space: 49, delete: 51, backspace: 51, escape: 53, esc: 53,
  left: 123, right: 124, down: 125, up: 126, home: 115, end: 119, pageup: 116, pagedown: 121,
  forwarddelete: 117, f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100,
  f9: 101, f10: 109, f11: 103, f12: 111,
};
const MODS = {
  cmd: 'command down', command: 'command down', ctrl: 'control down', control: 'control down',
  alt: 'option down', opt: 'option down', option: 'option down', shift: 'shift down',
};
const NAMED_CHARS = {
  plus: '+', minus: '-', comma: ',', period: '.', slash: '/', backslash: '\\',
  quote: "'", semicolon: ';', equal: '=', grave: '`',
};

function requireMac(what) {
  if (!IS_MAC) throw new Error(`La acción "${what}" solo funciona en macOS`);
}

function openTarget(target) {
  if (IS_MAC) return run('open', [target]);
  if (IS_WIN) return run('cmd', ['/c', 'start', '', target]);
  return run('xdg-open', [target]);
}

function keyScript(combo) {
  const parts = String(combo)
    .toLowerCase()
    .split('+')
    .map((s) => s.trim())
    .filter(Boolean);
  const mods = [];
  let key = null;
  parts.forEach((p) => {
    if (MODS[p]) mods.push(MODS[p]);
    else key = p;
  });
  if (!key) throw new Error('Combinación sin tecla: ' + combo);
  const using = mods.length ? ' using {' + mods.join(', ') + '}' : '';
  if (KEY_CODES[key] !== undefined) {
    return `tell application "System Events" to key code ${KEY_CODES[key]}${using}`;
  }
  if (NAMED_CHARS[key]) key = NAMED_CHARS[key];
  if (key.length === 1) return `tell application "System Events" to keystroke "${escAS(key)}"${using}`;
  throw new Error('Tecla desconocida: ' + key);
}

async function activate(app, wait) {
  if (!app) return;
  await osascript(`tell application "${escAS(app)}" to activate`);
  await sleep(wait || 350);
}

async function media(command, cfg) {
  requireMac('media');
  const verbs = {
    playpause: 'playpause', play: 'play', pause: 'pause',
    next: 'next track', previous: 'previous track', prev: 'previous track',
  };
  const verb = verbs[command];
  if (!verb) throw new Error('Comando multimedia desconocido: ' + command);
  const apps = (cfg.media && cfg.media.apps) || ['Spotify', 'Music'];
  for (const app of apps) {
    const running = await osascript(`application "${escAS(app)}" is running`, 4000).catch(() => 'false');
    if (running === 'true') {
      await osascript(`tell application "${escAS(app)}" to ${verb}`);
      return app;
    }
  }
  if ((command === 'playpause' || command === 'play') && apps[0]) {
    await osascript(`tell application "${escAS(apps[0])}" to play`);
    return apps[0];
  }
  throw new Error('No hay ningún reproductor abierto');
}

async function execute(action, cfg, depth) {
  depth = depth || 0;
  if (depth > 5) throw new Error('Demasiadas acciones anidadas');
  if (!action || typeof action !== 'object') throw new Error('Acción vacía');

  switch (action.type) {
    case 'app': {
      if (!action.app) throw new Error('Falta "app"');
      const extra = Array.isArray(action.args) ? action.args.map(String) : [];
      if (IS_MAC) {
        const args = ['-a', action.app];
        if (extra.length) args.push('--args', ...extra);
        await run('open', args);
      } else if (IS_WIN) {
        await run('cmd', ['/c', 'start', '', action.app, ...extra]);
      } else {
        spawn(action.app, extra, { detached: true, stdio: 'ignore' }).unref();
      }
      return `Abriendo ${action.app}`;
    }

    case 'url':
    case 'open': {
      const target = action.url || action.path || action.target;
      if (!target) throw new Error('Falta "url" o "path"');
      if (IS_MAC && action.app) await run('open', ['-a', action.app, expandHome(target)]);
      else await openTarget(expandHome(target));
      return 'Abierto';
    }

    case 'shell': {
      if (!action.command) throw new Error('Falta "command"');
      const shell = IS_WIN ? 'cmd' : '/bin/sh';
      const args = IS_WIN ? ['/c', action.command] : ['-c', action.command];
      const out = await run(shell, args, {
        cwd: expandHome(action.cwd) || os.homedir(),
        timeout: (Number(action.timeout) || 30) * 1000,
      });
      return out ? out.slice(-400) : 'Listo';
    }

    case 'keys': {
      requireMac('keys');
      await activate(action.app, action.activateDelay);
      const combos = Array.isArray(action.keys) ? action.keys : [action.keys];
      for (let i = 0; i < combos.length; i++) {
        if (i) await sleep(Number(action.delay) || 120);
        await osascript(keyScript(combos[i]));
      }
      return 'Teclas enviadas';
    }

    case 'text': {
      requireMac('text');
      await activate(action.app, action.activateDelay);
      await osascript(`tell application "System Events" to keystroke "${escAS(action.text || '')}"`);
      if (action.enter) await osascript('tell application "System Events" to key code 36');
      return 'Texto escrito';
    }

    case 'applescript': {
      requireMac('applescript');
      if (!action.script) throw new Error('Falta "script"');
      const out = await osascript(String(action.script), 30000);
      return out || 'Listo';
    }

    case 'volume': {
      requireMac('volume');
      if (action.mute !== undefined) {
        const s =
          action.mute === 'toggle'
            ? 'set volume output muted (not (output muted of (get volume settings)))'
            : `set volume output muted ${action.mute ? 'true' : 'false'}`;
        await osascript(s);
        const muted = await osascript('output muted of (get volume settings)').catch(() => '');
        return muted === 'true' ? 'Silenciado' : 'Sonido activado';
      }
      if (action.set !== undefined) {
        const v = Math.max(0, Math.min(100, Math.round(Number(action.set) || 0)));
        await osascript(`set volume output volume ${v}`);
      } else {
        const ch = Math.round(Number(action.change) || 0);
        await osascript(
          `set volume output muted false\nset volume output volume ((output volume of (get volume settings)) + (${ch}))`
        );
      }
      const v = await osascript('output volume of (get volume settings)').catch(() => '');
      return v ? `Volumen ${v}%` : 'Volumen ajustado';
    }

    case 'media': {
      const app = await media(action.command, cfg);
      return app;
    }

    case 'multi': {
      const steps = action.steps || [];
      for (const step of steps) {
        await execute(step, cfg, depth + 1);
        if (step.wait) await sleep(Number(step.wait));
      }
      return 'Secuencia completada';
    }

    case 'obs':
      return await obs.execute(action);

    case 'page':
    case 'reload':
      return 'Acción del cliente';

    default:
      throw new Error(`Tipo de acción desconocido: ${action.type}`);
  }
}

module.exports = { execute };
