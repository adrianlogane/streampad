/*
 * StreamPad — cliente (estilo CyberDeck).
 * Escrito en ES5 puro (sin fetch, Promises, let/const ni funciones flecha) para que
 * funcione en iPads y teléfonos antiguos: iOS 7+ y Android 4.4+.
 */
(function () {
  'use strict';

  var DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  var DAYS_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  var MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var HUD_H = 54;
  var RAIL_W = 184;
  var BAR_H = 40;

  var cfg = null;
  var version = 0;
  var profileIndex = 0;
  var pageIndex = 0;
  var state = null;
  var levels = null;
  var serverDelta = 0;
  var serverTz = -new Date().getTimezoneOffset();
  var tiles = [];
  var MI = {};
  var E = {};
  var styleEl;
  var pollTimer = null;
  var inFlight = false;
  var pollingStarted = false;
  var toastTimer = null;
  var memStore = {};
  var lay = { railOn: false, barOn: false, hudOn: false, W: 0, H: 0 };

  // ===================== utilidades =====================
  function storeGet(k) {
    try { return window.localStorage.getItem(k); } catch (e) { return memStore[k] == null ? null : memStore[k]; }
  }
  function storeSet(k, v) {
    try { window.localStorage.setItem(k, v); } catch (e) { memStore[k] = v; }
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.appendChild(document.createTextNode(String(text)));
    return e;
  }
  function setText(node, text) {
    text = text == null ? '' : String(text);
    if (node._t !== text) {
      node._t = text;
      node.textContent = text;
    }
  }
  function hasClass(n, c) { return (' ' + n.className + ' ').indexOf(' ' + c + ' ') !== -1; }
  function addClass(n, c) { if (!hasClass(n, c)) n.className = n.className ? n.className + ' ' + c : c; }
  function removeClass(n, c) {
    n.className = (' ' + n.className + ' ').replace(' ' + c + ' ', ' ').replace(/^\s+|\s+$/g, '');
  }
  function setClass(n, c) { if (n.className !== c) n.className = c; }
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function show(node, on) {
    var v = on ? '' : 'none';
    if (node.style.display !== v) node.style.display = v;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function luma(hex) {
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
    if (!m) return 1;
    return (0.2126 * parseInt(m[1], 16) + 0.7152 * parseInt(m[2], 16) + 0.0722 * parseInt(m[3], 16)) / 255;
  }
  function rgba(hex, a) {
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
    if (!m) return hex;
    return 'rgba(' + parseInt(m[1], 16) + ',' + parseInt(m[2], 16) + ',' + parseInt(m[3], 16) + ',' + a + ')';
  }

  function nowServer() { return Date.now() + serverDelta; }
  /** Fecha cuyos campos UTC equivalen a la hora local del Mac (o de la zona indicada). */
  function wallDate(offsetMin, ts) {
    return new Date((ts == null ? nowServer() : ts) + (offsetMin == null ? serverTz : offsetMin) * 60000);
  }
  function fmtTime(d, seconds) {
    var h = d.getUTCHours();
    var suf = '';
    var hs;
    if (cfg && cfg.client.hour12) {
      suf = h < 12 ? ' AM' : ' PM';
      h = h % 12;
      if (h === 0) h = 12;
      hs = String(h);
    } else {
      hs = pad(h);
    }
    return hs + ':' + pad(d.getUTCMinutes()) + (seconds ? ':' + pad(d.getUTCSeconds()) : '') + suf;
  }
  function fmtDate(d) {
    var s = DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' de ' + MONTHS[d.getUTCMonth()];
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function fmtDateShort(d) {
    return (DAYS_SHORT[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS_SHORT[d.getUTCMonth()] + ' ' + d.getUTCFullYear()).toUpperCase();
  }
  function fmtTokens(n) {
    if (n == null || isNaN(n)) return '—';
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + 'k';
    return String(Math.round(n));
  }
  function fmtCost(c) { return '$' + (c >= 100 ? c.toFixed(0) : c.toFixed(2)); }
  function fmtDur(ms) {
    if (ms <= 0) return '0 min';
    var m = Math.floor(ms / 60000);
    var h = Math.floor(m / 60);
    m = m % 60;
    return h ? h + ' h ' + pad(m) + ' min' : m + ' min';
  }
  function fmtAgo(ts) {
    var s = Math.max(0, (nowServer() - ts) / 1000);
    if (s < 90) return 'hace un momento';
    if (s < 3600) return 'hace ' + Math.round(s / 60) + ' min';
    if (s < 86400) return 'hace ' + Math.round(s / 3600) + ' h';
    return 'hace ' + Math.round(s / 86400) + ' días';
  }
  function fmtTimecode(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor((s % 3600) / 60)) + ':' + pad(s % 60);
  }
  function fmtBytes(b) { return (b / 1073741824).toFixed(1) + ' GB'; }
  function fmtDb(db) { return db == null || db <= -60 ? '-∞' : (db > 0 ? '+' : '') + (Math.round(db * 10) / 10).toFixed(1); }
  function pct(a, b) { return b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0; }
  function levelColor(p) {
    var th = cfg.theme;
    return p >= 90 ? th.danger : p >= 70 ? th.warn : th.accent;
  }
  function cyber() { return !cfg || cfg.theme.style !== 'classic'; }
  function curProfile() { return cfg.profiles[profileIndex] || cfg.profiles[0]; }
  function curPages() { return curProfile().pages; }
  function obsState() { return state && state.obs; }
  function obsOffline(o) { return !o || !o.connected; }
  function outElapsed(o, running) {
    if (!o || !o.active) return 0;
    return o.duration + (running ? Math.max(0, nowServer() - o.at) : 0);
  }

  // ===================== íconos =====================
  function isImage(s) { return /^(https?:|\/)/.test(s) || /\.(png|jpe?g|gif|svg|webp)$/i.test(s); }
  function imgUrl(s) { return /^(https?:|\/)/.test(s) ? s : '/icons/' + s; }
  function initials(s) {
    var w = String(s).split(/\s+/);
    return ((w[0] || '').charAt(0) + (w[1] || '').charAt(0)).toUpperCase() || '?';
  }
  /**
   * Crea un ícono: nombre de Material Symbol ("mic", "ms:videocam"), emoji/texto,
   * ícono de app del Mac ("app:Safari") o imagen ("logo.png").
   */
  function makeIcon(spec, fallback, onFail) {
    var wrap = el('span', 'ic');
    if (!spec) return wrap;
    if (/^app:/.test(spec) || isImage(spec)) {
      var img = new Image();
      img.alt = '';
      img.onerror = function () {
        if (img.parentNode) img.parentNode.removeChild(img);
        wrap.className = 'ic ic-txt';
        wrap.appendChild(document.createTextNode(initials(/^app:/.test(spec) ? spec.slice(4) : fallback || '?')));
        wrap._len = 2;
        if (onFail) onFail();
      };
      img.src = /^app:/.test(spec) ? '/icon?app=' + encodeURIComponent(spec.slice(4)) : imgUrl(spec);
      wrap.appendChild(img);
      wrap.className = 'ic ic-img';
      return wrap;
    }
    var name = /^ms:/.test(spec) ? spec.slice(3) : spec;
    if (MI[name]) {
      wrap.className = 'ic ms';
      wrap.appendChild(document.createTextNode(String.fromCharCode(MI[name])));
      wrap._len = 1;
      return wrap;
    }
    wrap.className = 'ic ic-txt';
    wrap.appendChild(document.createTextNode(spec));
    wrap._len = spec.length;
    return wrap;
  }
  function msIcon(name, cls) {
    var s = el('span', 'ms' + (cls ? ' ' + cls : ''));
    if (MI[name]) s.appendChild(document.createTextNode(String.fromCharCode(MI[name])));
    return s;
  }

  // ===================== red =====================
  function api(method, url, body, cb) {
    var x = new XMLHttpRequest();
    var done = false;
    function finish(st, data) {
      if (done) return;
      done = true;
      cb(st, data);
    }
    x.open(method, url, true);
    try { x.timeout = 12000; } catch (e) {}
    x.setRequestHeader('X-Pin', storeGet('streampad.pin') || '');
    if (method === 'POST') {
      x.setRequestHeader('Content-Type', 'application/json');
      x.setRequestHeader('X-StreamPad', '1');
    }
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      var data = null;
      try { data = JSON.parse(x.responseText); } catch (e) {}
      finish(x.status, data);
    };
    x.ontimeout = function () { finish(0, null); };
    x.onerror = function () { finish(0, null); };
    try { x.send(body ? JSON.stringify(body) : null); } catch (e) { finish(0, null); }
  }
  function pinQ() {
    var p = storeGet('streampad.pin');
    return p ? '&pin=' + encodeURIComponent(p) : '';
  }

  var askingPin = false;
  function askPin(retry) {
    if (askingPin) return;
    askingPin = true;
    setTimeout(function () {
      var p = window.prompt('Este StreamPad está protegido. Ingresa el PIN:', '');
      askingPin = false;
      if (p !== null) storeSet('streampad.pin', p);
      retry();
    }, 60);
  }

  function loadIcons(cb) {
    api('GET', '/fonts/symbols.json', null, function (st, data) {
      if (st === 200 && data) MI = data;
      cb();
    });
  }

  function loadConfig() {
    api('GET', '/api/config', null, function (st, data) {
      if (st === 401) return askPin(loadConfig);
      if (st !== 200 || !data || !data.config) {
        setOnline(false);
        setTimeout(loadConfig, 3000);
        return;
      }
      cfg = data.config;
      version = data.version;
      profileIndex = clamp(data.profile || 0, 0, cfg.profiles.length - 1);
      pageIndex = savedPage();
      var qm = /[?&]page=([^&]+)/.exec(window.location.search);
      if (qm && !loadConfig.didQuery) {
        loadConfig.didQuery = true;
        var qv = decodeURIComponent(qm[1]);
        var pages = curPages();
        if (/^\d+$/.test(qv)) pageIndex = parseInt(qv, 10) - 1;
        else for (var pi = 0; pi < pages.length; pi++) if (pages[pi].name === qv) pageIndex = pi;
      }
      if (pageIndex >= curPages().length || pageIndex < 0) pageIndex = 0;
      var boot = document.getElementById('boot');
      if (boot) boot.parentNode.removeChild(boot);
      document.body.className = cyber() ? 'cd' : 'classic';
      applyTheme();
      buildChrome();
      render();
      if (!pollingStarted) {
        pollingStarted = true;
        poll();
        levelsLoop();
      }
    });
  }

  function savedPage() {
    var v = parseInt(storeGet('streampad.page.' + profileIndex), 10);
    return isNaN(v) ? 0 : v;
  }

  function poll() {
    clearTimeout(pollTimer);
    if (inFlight) return;
    inFlight = true;
    api('GET', '/api/state', null, function (st, data) {
      inFlight = false;
      var delay = Math.max(1, (cfg && cfg.client.pollSeconds) || 5) * 1000;
      if (st === 401) return askPin(poll);
      if (st === 200 && data) {
        serverDelta = data.now - Date.now();
        if (typeof data.tzOffset === 'number') serverTz = data.tzOffset;
        state = data;
        setOnline(true, data.error);
        if (data.version !== version) loadConfig();
        else if (cfg && data.profile !== profileIndex && data.profile < cfg.profiles.length) {
          profileIndex = data.profile;
          pageIndex = clamp(savedPage(), 0, curPages().length - 1);
          render();
        } else updateAll();
      } else {
        setOnline(false);
        delay = 3000;
      }
      pollTimer = setTimeout(poll, delay);
    });
  }
  function pollSoon(ms) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, ms || 400);
  }

  /** Niveles de audio en vivo (solo mientras algo visible los usa). */
  function levelsLoop() {
    var need = cfg && cfg.meters && !document.hidden && (lay.railOn || needsLevels());
    if (!need) {
      setTimeout(levelsLoop, 1000);
      return;
    }
    api('GET', '/api/obs/levels', null, function (st, data) {
      if (st === 200 && data) {
        levels = data;
        applyLevels();
      }
      setTimeout(levelsLoop, st === 200 ? 220 : 2000);
    });
  }
  function needsLevels() {
    for (var i = 0; i < tiles.length; i++) if (tiles[i].r.levels) return true;
    return false;
  }
  function applyLevels() {
    for (var i = 0; i < tiles.length; i++) if (tiles[i].r.levels) tiles[i].r.levels(tiles[i]);
    updateRailMeter();
  }
  function levelOf(name) {
    var v = levels && levels.inputs ? levels.inputs[name] : null;
    return v == null ? -100 : v;
  }

  function setOnline(ok, err) {
    if (!E.dot) return;
    var c = 'dot ' + (ok ? 'on' : 'off');
    setClass(E.dot, c);
    setClass(E.dot2, c);
    var title = (cfg && cfg.client.title) || '';
    var msg = ok ? (err ? '⚠ ' + err : '') : 'SIN CONEXIÓN CON EL COMPUTADOR';
    setText(E.hudMsg, msg);
    setText(E.status, ok ? (err ? '⚠ ' + err : lay.hudOn ? '' : title) : 'Sin conexión…');
  }

  // ===================== tema =====================
  function applyTheme() {
    var t = cfg.theme;
    var css =
      'html,body,#rail,#hud,#bar{background:' + t.background + ';color:' + t.text + ';}' +
      '#hud,#bar{background:' + (t.surface || t.background) + ';}' +
      '.tile{background:' + t.tile + ';border-radius:' + t.radius + 'px;}' +
      'body.cd .tile{border:1px solid ' + rgba('#ffffff', 0.05) + ';}' +
      'body.cd .tile-button{border-color:' + t.border + ';}' +
      '.tile.pressed{background:' + t.tileActive + ';}' +
      'body.cd .tile.pressed{border-color:' + t.accent + ';background:' + rgba(t.accent, 0.12) + ';}' +
      '.muted,.k-sub,.w-head,.sc-sub{color:' + t.muted + ';}' +
      '.accent,.v-accent{color:' + t.accent + ';}.v-ok{color:' + t.ok + ';}.v-warn{color:' + t.warn + ';}.v-danger{color:' + t.danger + ';}' +
      '.meter,.ms-groove,.ms-meter{background:' + rgba('#000000', 0.35) + ';}' +
      '.meter-fill,.wk-bar,.dot-accent,.ms-track-fill{background:' + t.accent + ';}' +
      '.k-ico{background:' + rgba('#000000', 0.28) + ';color:' + t.accent + ';}' +
      '.k-bar{background:' + rgba(t.muted, 0.25) + ';}' +
      '.tile.ok{box-shadow:inset 0 0 0 2px ' + t.ok + ';}' +
      '.tile.err{box-shadow:inset 0 0 0 2px ' + t.danger + ';}' +
      '.dot.on{background:' + t.ok + ';}.dot.off{background:' + t.danger + ';}' +
      '.tab,.nav-item{color:' + t.muted + ';}' +
      '.tab.active{color:' + t.text + ';border-bottom-color:' + t.accent + ';}' +
      '.nav-item.active{background:' + t.accent + ';color:' + t.background + ';box-shadow:0 0 18px ' + rgba(t.accent, 0.35) + ';}' +
      '.nav-item.active .ms{color:' + t.background + ';}' +
      '.rail-logo{background:' + t.tile + ';color:' + t.accent + ';}' +
      '.rail-foot,.hud-clock,.menu-panel,.k-badge,.hud-prof,.on-air-box,.mix-btn,.pill{background:' + rgba('#000000', 0.32) + ';}' +
      '.rail-foot{border:1px solid ' + rgba('#ffffff', 0.06) + ';}' +
      '.hud-panic{background:' + t.danger + ';color:#fff;}' +
      '#toast{background:' + t.tileActive + ';color:' + t.text + ';border:1px solid ' + t.border + ';}' +
      // Estados de los botones
      '.st-program .k-badge,.sc.pgm{background:' + t.secondary + ';color:#fff;}' +
      '.st-program .k-bar{background:' + t.secondary + ';}' +
      '.st-program{box-shadow:0 0 14px ' + rgba(t.secondary, 0.35) + ';}' +
      '.st-preview .k-badge{color:' + t.ok + ';}.st-preview .k-bar,.sc.pvw .sc-bar{background:' + t.ok + ';}' +
      '.sc.pvw{box-shadow:inset 0 0 0 2px ' + t.ok + ';}' +
      '.st-live .k-badge,.st-rec .k-badge,.b-live,.b-rec{color:' + t.danger + ';}' +
      '.st-live .k-bar,.st-rec .k-bar{background:' + t.danger + ';}' +
      '.st-live,.st-rec{box-shadow:0 0 16px ' + rgba(t.danger, 0.35) + ';}' +
      '.st-muted .k-badge{background:' + t.danger + ';color:#fff;}' +
      '.st-muted .k-ico{background:' + t.danger + ';color:#fff;}' +
      '.st-muted .k-label{color:' + rgba(t.danger, 1) + ';}' +
      '.st-muted .k-bar{background:' + t.danger + ';}' +
      '.st-paused .k-badge,.st-warn .k-badge{color:' + t.warn + ';}.st-paused .k-bar,.st-warn .k-bar{background:' + t.warn + ';}' +
      '.st-on .k-bar{background:' + t.accent + ';}' +
      '.st-on .k-dot{background:' + t.accent + ';box-shadow:0 0 10px ' + t.accent + ';}' +
      'body.cd .st-on{border-color:' + rgba(t.accent, 0.55) + ';box-shadow:0 0 14px ' + rgba(t.accent, 0.25) + ';}' +
      'body.classic .st-program,body.classic .st-live,body.classic .st-rec,body.classic .st-muted{box-shadow:inset 0 0 0 3px ' + t.danger + ';}' +
      'body.classic .st-preview{box-shadow:inset 0 0 0 3px ' + t.ok + ';}' +
      'body.classic .st-on{box-shadow:inset 0 0 0 3px ' + t.accent + ';}' +
      // OBS
      '.air-dot.on,.pill.on,.hud-live.on .hud-dot{background:' + t.danger + ';}' +
      '.pill.on,.hud-live.on{color:' + t.danger + ';}' +
      '.rec-chip{background:' + rgba(t.danger, 0.18) + ';color:' + t.danger + ';border:1px solid ' + rgba(t.danger, 0.4) + ';}' +
      '.sc{background:' + t.tileActive + ';}' +
      '.sc.pgm .sc-sub{color:' + rgba('#ffffff', 0.85) + ';}' +
      '.obs-trans,.mix-btn{border:1px solid ' + t.border + ';}' +
      '.obs-trans.on{background:' + t.ok + ';color:#fff;}' +
      '.ms-thumb{background:' + t.tileActive + ';border:1px solid ' + rgba('#ffffff', 0.18) + ';}' +
      '.ms-thumb-line{background:' + t.accent + ';}' +
      '.ms-mute,.ms-mon,.ms-chip{background:' + t.tileActive + ';}' +
      '.ms-strip.muted .ms-mute{background:' + t.danger + ';color:#fff;}' +
      '.ms-strip.muted .ms-track-fill{background:' + t.muted + ';}' +
      '.ms-mon.on,.ms-chip.on{background:' + t.accent + ';color:' + t.background + ';}' +
      '.ms-strip{background:' + rgba('#000000', 0.22) + ';border-top:3px solid ' + t.accent + ';}' +
      '.ms-strip.muted{border-top-color:' + t.danger + ';}' +
      '.mix-all.on{background:' + t.danger + ';color:#fff;}' +
      '.mx-row.muted .mx-mute{background:' + t.danger + ';color:#fff;}' +
      '.mx-mute,.mx-btn{background:' + t.tileActive + ';}' +
      '.lvl-grad{background:-webkit-linear-gradient(bottom,' + t.ok + ' 0%,' + t.ok + ' 62%,' + t.warn + ' 84%,' + t.danger + ' 100%);' +
      'background:linear-gradient(to top,' + t.ok + ' 0%,' + t.ok + ' 62%,' + t.warn + ' 84%,' + t.danger + ' 100%);}' +
      '.lvl-grad-h{background:-webkit-linear-gradient(left,' + t.ok + ' 0%,' + t.ok + ' 60%,' + t.accent + ' 78%,' + t.danger + ' 100%);' +
      'background:linear-gradient(to right,' + t.ok + ' 0%,' + t.ok + ' 60%,' + t.accent + ' 78%,' + t.danger + ' 100%);}' +
      '.seg{background:' + rgba('#ffffff', 0.06) + ';}' +
      '.seg.on.s0{background:' + t.ok + ';}.seg.on.s1{background:' + t.accent + ';}.seg.on.s2{background:' + t.secondary + ';}.seg.on.s3{background:' + t.danger + ';}' +
      '.pf-card{background:' + t.tile + ';border:1px solid ' + rgba('#ffffff', 0.06) + ';}' +
      '.pf-card.active{border-color:' + t.accent + ';box-shadow:0 0 22px ' + rgba(t.accent, 0.18) + ';}' +
      '.pf-btn{background:' + t.tileActive + ';}' +
      '.pf-card.active .pf-btn{background:' + t.accent + ';color:' + t.background + ';}' +
      '.pf-ico{background:' + rgba(t.accent, 0.12) + ';color:' + t.accent + ';}' +
      '.pf-badge{background:' + rgba(t.secondary, 0.25) + ';color:' + t.secondary + ';}' +
      '.pf-card.active .pf-badge{background:' + rgba(t.danger, 0.2) + ';color:' + t.danger + ';}' +
      '.menu-item.active{border-color:' + t.accent + ';}';
    if (styleEl.styleSheet) styleEl.styleSheet.cssText = css;
    else styleEl.textContent = css;
  }

  // ===================== estructura de la pantalla =====================
  function buildShell() {
    styleEl = document.createElement('style');
    document.getElementsByTagName('head')[0].appendChild(styleEl);
    E.grid = el('div');
    E.grid.id = 'grid';

    // HUD superior
    E.hud = el('div');
    E.hud.id = 'hud';
    var left = E.hud.appendChild(el('div', 'hud-left'));
    E.live = left.appendChild(el('span', 'hud-live'));
    E.live.appendChild(el('span', 'hud-dot'));
    E.liveTxt = E.live.appendChild(el('span', '', 'OFFLINE'));
    E.liveTime = E.live.appendChild(el('span', 'hud-time'));
    E.rec = left.appendChild(el('span', 'hud-live hud-rec'));
    E.rec.appendChild(el('span', 'hud-dot'));
    E.recTxt = E.rec.appendChild(el('span', '', 'REC'));
    E.profWrap = left.appendChild(el('span', 'hud-item hud-profwrap'));
    E.profLabel = E.profWrap.appendChild(el('span', 'hud-k', 'PERFIL:'));
    E.prof = E.profWrap.appendChild(el('span', 'hud-prof'));
    E.prof.appendChild(msIcon('bolt'));
    E.profName = E.prof.appendChild(el('span', ''));
    E.prof.appendChild(msIcon('expand_more'));
    bindPress(E.prof, openProfileMenu);
    E.kbps = left.appendChild(el('span', 'hud-item hud-stat'));
    E.kbps.appendChild(msIcon('speed'));
    E.kbpsTxt = E.kbps.appendChild(el('span', ''));
    E.fps = left.appendChild(el('span', 'hud-item hud-stat'));
    E.fps.appendChild(msIcon('memory'));
    E.fpsTxt = E.fps.appendChild(el('span', ''));
    E.hudMsg = left.appendChild(el('span', 'hud-item hud-msg'));
    var right = E.hud.appendChild(el('div', 'hud-right'));
    E.clock = right.appendChild(el('span', 'hud-clock'));
    E.clockTime = E.clock.appendChild(el('span', ''));
    E.clockTz = E.clock.appendChild(el('span', 'hud-tz'));
    E.panic = right.appendChild(el('span', 'hud-panic'));
    E.panic.appendChild(msIcon('emergency'));
    E.panicTxt = E.panic.appendChild(el('span', '', 'PANIC'));
    bindPress(E.panic, panic);
    E.dot = right.appendChild(el('span', 'dot'));

    // Menú lateral
    E.rail = el('div');
    E.rail.id = 'rail';
    var brand = E.rail.appendChild(el('div', 'rail-brand'));
    E.logo = brand.appendChild(el('span', 'rail-logo'));
    E.logo.appendChild(msIcon('grid_view'));
    var bt = brand.appendChild(el('div', 'rail-titles'));
    E.brandTitle = bt.appendChild(el('div', 'rail-title'));
    E.brandSub = bt.appendChild(el('div', 'rail-sub'));
    E.nav = E.rail.appendChild(el('div', 'rail-nav'));
    E.railFoot = E.rail.appendChild(el('div', 'rail-foot'));
    var rf = E.railFoot.appendChild(el('div', 'rf-top'));
    E.rfVal = rf.appendChild(el('span', 'rf-val v-ok'));
    rf.appendChild(el('span', '', 'MASTER OUT'));
    var rfm = E.railFoot.appendChild(el('div', 'rf-meter'));
    E.rfFill = rfm.appendChild(el('div', 'rf-fill'));
    E.rfFill.appendChild(el('div', 'lvl-grad-h'));
    var rfb = E.railFoot.appendChild(el('div', 'rf-bot'));
    E.rfFps = rfb.appendChild(el('span', 'rf-fps'));
    E.rfCpu = rfb.appendChild(el('span', ''));

    // Barra inferior
    E.bar = el('div');
    E.bar.id = 'bar';
    E.tabs = E.bar.appendChild(el('div'));
    E.tabs.id = 'tabs';
    var stw = E.bar.appendChild(el('div'));
    stw.id = 'status';
    E.status = stw.appendChild(el('span'));
    E.dot2 = stw.appendChild(el('span', 'dot'));

    E.toast = el('div');
    E.toast.id = 'toast';
    E.menu = el('div');
    E.menu.id = 'menu';
    E.menu.style.display = 'none';

    var b = document.body;
    b.appendChild(E.grid);
    b.appendChild(E.rail);
    b.appendChild(E.hud);
    b.appendChild(E.bar);
    b.appendChild(E.toast);
    b.appendChild(E.menu);
  }

  function buildChrome() {
    setText(E.brandTitle, cfg.client.title || 'CYBERDECK');
    setText(E.brandSub, cfg.client.subtitle || '');
    show(E.panic, !!cfg.panic);
    if (cfg.panic) setText(E.panicTxt, cfg.panic.label || 'PANIC');
  }

  function renderNav() {
    var pages = curPages();
    E.nav.innerHTML = '';
    E.tabs.innerHTML = '';
    for (var i = 0; i < pages.length; i++) {
      (function (i) {
        var p = pages[i];
        var item = E.nav.appendChild(el('div', 'nav-item' + (i === pageIndex ? ' active' : '')));
        var ic = makeIcon(p.icon || 'dashboard');
        ic.className += ' nav-ic';
        item.appendChild(ic);
        item.appendChild(el('span', 'nav-name', p.name));
        bindPress(item, function () { setPage(i); });
        if (pages.length > 1) {
          var tab = E.tabs.appendChild(el('span', 'tab' + (i === pageIndex ? ' active' : ''), p.name));
          bindPress(tab, function () { setPage(i); });
        }
      })(i);
    }
    setText(E.profName, curProfile().name.toUpperCase());
  }

  function render() {
    E.grid.innerHTML = '';
    tiles = [];
    var page = curPages()[pageIndex];
    for (var i = 0; i < page.tiles.length; i++) {
      var def = page.tiles[i];
      var node = el('div');
      var r = R[def.type] || R.unknown;
      var t = { def: def, el: node, refs: {}, r: r, base: 'tile tile-' + def.type };
      node.className = t.base;
      if (def.color && def.type !== 'button') node.style.background = def.color;
      if (def.textColor && def.type !== 'button') node.style.color = def.textColor;
      r.create(t);
      E.grid.appendChild(node);
      tiles.push(t);
    }
    renderNav();
    layout();
    updateAll();
    tickAll();
  }

  function layout() {
    if (!cfg) return;
    var W = window.innerWidth || document.documentElement.clientWidth;
    var H = window.innerHeight || document.documentElement.clientHeight;
    var pages = curPages();
    var nav = cfg.client.nav || 'auto';
    var hudOn = cfg.client.header !== false;
    var railOn = nav === 'side' || (nav === 'auto' && W >= 900);
    var barOn = !railOn && nav !== 'none' && (pages.length > 1 || !hudOn);
    lay = { railOn: railOn, barOn: barOn, hudOn: hudOn, W: W, H: H };
    var left = railOn ? RAIL_W : 0;
    var top = hudOn ? HUD_H : 0;
    var bottom = barOn ? BAR_H : 0;
    show(E.rail, railOn);
    show(E.hud, hudOn);
    show(E.bar, barOn);
    show(E.railFoot, !!cfg.obs);
    E.rail.style.width = RAIL_W + 'px';
    E.hud.style.left = left + 'px';
    E.hud.style.height = HUD_H + 'px';
    var hudW = W - left;
    show(E.kbps, !!cfg.obs && hudW >= 760);
    show(E.fps, !!cfg.obs && hudW >= 860);
    show(E.live, !!cfg.obs);
    show(E.profWrap, cfg.profiles.length > 1 || hudW >= 640);
    show(E.profLabel, hudW >= 900);
    show(E.clockTz, hudW >= 560);
    E.grid.style.left = left + 'px';
    E.grid.style.top = top + 'px';
    var gw = W - left;
    var gh = H - top - bottom;
    E.grid.style.width = gw + 'px';
    E.grid.style.height = gh + 'px';

    var page = pages[pageIndex];
    var gap = Number(cfg.theme.gap);
    if (isNaN(gap)) gap = 8;
    var rotate = cfg.client.autoRotate !== false && gh > gw && page.cols > page.rows;
    var gc = rotate ? page.rows : page.cols;
    var gr = rotate ? page.cols : page.rows;
    var cw = (gw - gap) / gc;
    var ch = (gh - gap) / gr;
    var base = clamp(Math.min(cw, ch) * 0.12, 11, 22);

    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      var d = t.def;
      var x = d.x, y = d.y, w = d.w, h = d.h;
      if (rotate) { x = d.y; y = d.x; w = d.h; h = d.w; }
      var s = t.el.style;
      t.pw = Math.max(10, w * cw - gap);
      t.ph = Math.max(10, h * ch - gap);
      s.left = Math.round(gap + x * cw) + 'px';
      s.top = Math.round(gap + y * ch) + 'px';
      s.width = Math.round(t.pw) + 'px';
      s.height = Math.round(t.ph) + 'px';
      s.fontSize = base.toFixed(1) + 'px';
      t.base_font = base;
      t.gw = w;
      t.gh = h;
      t.sz = w === 1 && h === 1 ? 'sz-s' : w === 1 || h === 1 ? 'sz-m' : 'sz-l';
      if (t.r.layout) t.r.layout(t);
      applyClass(t);
    }
    updateHud();
  }

  function applyClass(t) {
    var c = t.base + ' ' + (t.sz || '') + (t.extra ? ' ' + t.extra : '') + (t.stateCls ? ' ' + t.stateCls : '');
    if (hasClass(t.el, 'pressed')) c += ' pressed';
    setClass(t.el, c);
  }

  function updateAll() {
    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      if (t.r.update) {
        try { t.r.update(t); } catch (e) { if (window.console) console.log(e); }
      }
    }
    updateHud();
  }
  function tickAll() {
    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      if (t.r.tick) {
        try { t.r.tick(t); } catch (e) { if (window.console) console.log(e); }
      }
    }
    tickHud();
  }
  function startTicker() {
    tickAll();
    setTimeout(startTicker, 1000 - (nowServer() % 1000) + 15);
  }

  // ---------- HUD ----------
  function updateHud() {
    if (!cfg) return;
    var o = obsState();
    if (cfg.obs && o && o.connected) {
      setText(E.kbpsTxt, (o.stream.active ? o.stream.kbps : 0) + ' KBPS');
      setText(E.fpsTxt, o.stats ? o.stats.fps + ' FPS · CPU ' + Math.round(o.stats.cpu) + '%' : '');
    } else if (cfg.obs) {
      setText(E.kbpsTxt, 'OBS OFF');
      setText(E.fpsTxt, '—');
    }
    tickHud();
    updateRailMeter();
  }
  function tickHud() {
    if (!cfg) return;
    var d = wallDate();
    setText(E.clockTime, fmtTime(d, cfg.client.showSeconds !== false));
    var off = serverTz;
    setText(E.clockTz, 'UTC' + (off >= 0 ? '+' : '-') + Math.floor(Math.abs(off) / 60) + (Math.abs(off) % 60 ? ':' + pad(Math.abs(off) % 60) : ''));
    var o = obsState();
    if (!cfg.obs) return;
    if (o && o.connected && o.stream.active) {
      setClass(E.live, 'hud-live on');
      setText(E.liveTxt, o.stream.reconnecting ? 'RECONECTANDO' : 'LIVE');
      setText(E.liveTime, fmtTimecode(outElapsed(o.stream, true)));
    } else {
      setClass(E.live, 'hud-live');
      setText(E.liveTxt, o && o.connected ? 'OFFLINE' : 'OBS OFF');
      setText(E.liveTime, '');
    }
    var rec = o && o.connected && o.record.active;
    show(E.rec, !!rec);
    if (rec) {
      setClass(E.rec, 'hud-live hud-rec on');
      setText(E.recTxt, (o.record.paused ? 'PAUSA ' : 'REC ') + fmtTimecode(outElapsed(o.record, !o.record.paused)));
    }
  }
  function updateRailMeter() {
    if (!cfg || !cfg.obs || !lay.railOn) return;
    var m = levels && levels.master ? Math.max(levels.master[0], levels.master[1]) : -100;
    E.rfFill.style.width = dbPos(m) * 100 + '%';
    setText(E.rfVal, fmtDb(m) + ' dB');
    var o = obsState();
    if (o && o.stats) {
      setText(E.rfCpu, 'CPU: ' + Math.round(o.stats.cpu) + '%');
      setText(E.rfFps, o.stats.fps.toFixed(1) + ' FPS');
    } else {
      setText(E.rfCpu, o && !o.connected ? 'OBS desconectado' : '');
      setText(E.rfFps, '');
    }
  }

  function setPage(i) {
    var n = curPages().length;
    pageIndex = ((i % n) + n) % n;
    storeSet('streampad.page.' + profileIndex, String(pageIndex));
    render();
  }
  function goPage(target) {
    if (target === 'next') return setPage(pageIndex + 1);
    if (target === 'prev') return setPage(pageIndex - 1);
    if (typeof target === 'number') return setPage(target);
    var pages = curPages();
    for (var i = 0; i < pages.length; i++) if (pages[i].name === target) return setPage(i);
    toast('No existe la página "' + target + '"');
  }
  function selectProfile(target) {
    var idx = -1;
    if (target === 'next') idx = (profileIndex + 1) % cfg.profiles.length;
    else if (typeof target === 'number') idx = target;
    else for (var i = 0; i < cfg.profiles.length; i++) if (cfg.profiles[i].name === target) idx = i;
    if (idx < 0 || idx >= cfg.profiles.length) return toast('No existe el perfil "' + target + '"');
    api('POST', '/api/profile', { index: idx }, function (st, data) {
      if (st === 401) return askPin(function () { selectProfile(target); });
      if (st !== 200) return toast('No se pudo cambiar de perfil');
      profileIndex = data.profile;
      pageIndex = clamp(savedPage(), 0, curPages().length - 1);
      closeMenu();
      render();
      toast('Perfil: ' + curProfile().name);
    });
  }
  function openProfileMenu() {
    E.menu.innerHTML = '';
    var panel = E.menu.appendChild(el('div', 'menu-panel'));
    panel.appendChild(el('div', 'menu-title', 'PERFILES'));
    for (var i = 0; i < cfg.profiles.length; i++) {
      (function (i) {
        var p = cfg.profiles[i];
        var it = panel.appendChild(el('div', 'menu-item' + (i === profileIndex ? ' active' : '')));
        var ic = makeIcon(p.icon || 'bolt');
        ic.className += ' menu-ic';
        it.appendChild(ic);
        var tx = it.appendChild(el('div', 'menu-tx'));
        tx.appendChild(el('div', 'menu-name', p.name));
        if (p.description) tx.appendChild(el('div', 'menu-desc muted', p.description));
        bindPress(it, function () { selectProfile(i); });
      })(i);
    }
    E.menu.style.display = '';
    E.menu.onclick = function (e) { if (e.target === E.menu) closeMenu(); };
    E.menu.ontouchend = function (e) { if (e.target === E.menu) { e.preventDefault(); closeMenu(); } };
  }
  function closeMenu() { E.menu.style.display = 'none'; }

  function panic() {
    if (!cfg.panic) return;
    if (cfg.panic.confirm !== false) {
      var q = typeof cfg.panic.confirm === 'string' ? cfg.panic.confirm : '¿Activar ' + (cfg.panic.label || 'PANIC') + '?';
      if (!window.confirm(q)) return;
    }
    runAction('panic', E.panic, { toast: true });
  }

  // ===================== interacción =====================
  function bindPress(node, fn) {
    var sx = 0, sy = 0, moved = false, touched = false;
    node.addEventListener('touchstart', function (e) {
      touched = true;
      var p = e.touches[0];
      sx = p.clientX;
      sy = p.clientY;
      moved = false;
      addClass(node, 'pressed');
    }, false);
    node.addEventListener('touchmove', function (e) {
      var p = e.touches[0];
      if (Math.abs(p.clientX - sx) > 12 || Math.abs(p.clientY - sy) > 12) {
        moved = true;
        removeClass(node, 'pressed');
      }
    }, false);
    node.addEventListener('touchend', function (e) {
      removeClass(node, 'pressed');
      if (!moved) {
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        fn();
      }
    }, false);
    node.addEventListener('touchcancel', function () { removeClass(node, 'pressed'); }, false);
    node.addEventListener('mousedown', function () { if (!touched) addClass(node, 'pressed'); }, false);
    node.addEventListener('mouseup', function () { removeClass(node, 'pressed'); }, false);
    node.addEventListener('mouseleave', function () { removeClass(node, 'pressed'); }, false);
    node.addEventListener('click', function (e) {
      e.stopPropagation();
      if (!touched) fn();
    }, false);
  }

  /** Arrastre vertical (faders). onMove recibe la posición 0..1 (1 = arriba). */
  function bindDrag(node, thumbPx, onMove, onEnd) {
    var dragging = false;
    function pos(y) {
      var rc = node.getBoundingClientRect();
      var h = rc.height - thumbPx();
      return clamp(1 - (y - rc.top - thumbPx() / 2) / (h > 0 ? h : 1), 0, 1);
    }
    node.addEventListener('touchstart', function (e) {
      if (e.cancelable) e.preventDefault();
      dragging = true;
      onMove(pos(e.touches[0].clientY));
    }, false);
    node.addEventListener('touchmove', function (e) {
      if (!dragging) return;
      if (e.cancelable) e.preventDefault();
      onMove(pos(e.touches[0].clientY));
    }, false);
    node.addEventListener('touchend', function () {
      if (!dragging) return;
      dragging = false;
      onEnd();
    }, false);
    node.addEventListener('mousedown', function (e) {
      dragging = true;
      onMove(pos(e.clientY));
      function mm(ev) { if (dragging) onMove(pos(ev.clientY)); }
      function mu() {
        dragging = false;
        document.removeEventListener('mousemove', mm, false);
        document.removeEventListener('mouseup', mu, false);
        onEnd();
      }
      document.addEventListener('mousemove', mm, false);
      document.addEventListener('mouseup', mu, false);
      e.preventDefault();
    }, false);
  }

  function bindSwipe() {
    var sx = 0, sy = 0, st = 0;
    E.grid.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      st = Date.now();
    }, false);
    E.grid.addEventListener('touchend', function (e) {
      if (!cfg || curPages().length < 2) return;
      var p = e.changedTouches[0];
      var dx = p.clientX - sx;
      var dy = p.clientY - sy;
      if (Date.now() - st < 800 && Math.abs(dx) > 80 && Math.abs(dx) > 2 * Math.abs(dy)) {
        setPage(pageIndex + (dx < 0 ? 1 : -1));
      }
    }, false);
  }

  function flash(node, cls) {
    addClass(node, cls);
    setTimeout(function () { removeClass(node, cls); }, 650);
  }

  function toast(msg) {
    if (!msg) return;
    setText(E.toast, msg);
    addClass(E.toast, 'show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { removeClass(E.toast, 'show'); }, 2600);
  }

  function runAction(id, node, def, extra) {
    if (node) addClass(node, 'busy');
    api('POST', '/api/action', { id: id, version: version, obs: extra }, function (st, data) {
      if (node) removeClass(node, 'busy');
      if (st === 200 && data && data.ok) {
        if (node) flash(node, 'ok');
        var ty = data.type;
        var wantToast = def && (def.toast === true || (def.toast !== false && /^(volume|shell|applescript)$/.test(ty)));
        if (wantToast) toast(data.message);
        if (ty === 'media' || ty === 'volume') pollSoon(500);
        if (ty === 'obs') pollSoon(150);
      } else if (st === 409) {
        toast('La configuración cambió; recargando…');
        loadConfig();
      } else if (st === 401) {
        askPin(function () { runAction(id, node, def, extra); });
      } else {
        if (node) flash(node, 'err');
        toast((data && data.error) || 'No se pudo ejecutar: sin conexión con el computador');
      }
    });
  }

  function trigger(t) {
    var d = t.def;
    var a = d.action;
    if (!a) return;
    if (a.type === 'page') return goPage(a.page);
    if (a.type === 'profile') return selectProfile(a.profile);
    if (a.type === 'reload') { window.location.reload(); return; }
    if (d.confirm) {
      var q = typeof d.confirm === 'string' ? d.confirm : '¿Ejecutar "' + (d.label || 'acción') + '"?';
      if (!window.confirm(q)) return;
    }
    runAction(d._id, t.el, d);
  }

  // ===================== widgets =====================
  var R = {};

  function widgetHead(t, text, rightText) {
    var head = t.el.appendChild(el('div', 'w-head'));
    var right = head.appendChild(el('span', 'w-head-right', rightText || ''));
    head.appendChild(el('span', 'dot-accent'));
    var title = head.appendChild(el('span', '', text));
    return { head: head, right: right, title: title };
  }

  // ---- Botón / tecla ----
  var BADGES = { program: 'PROGRAM', preview: 'PREVIEW', live: 'LIVE', rec: 'REC', paused: 'PAUSA', muted: 'MUTED', warn: 'RECONECT' };
  R.button = {
    create: function (t) {
      var d = t.def;
      var e = t.el;
      var r = t.refs;
      if (d.color) e.style.background = d.color;
      if (d.textColor) e.style.color = d.textColor;
      r.box = e.appendChild(el('div', 'k-ico'));
      var ic = d.iconColor || (d.accent && luma(d.accent) > 0.3 ? d.accent : '');
      if (ic) r.box.style.color = ic;
      // Sin ícono: monograma con las iniciales (como el ícono de una app)
      var spec = d.icon || (d.label ? initials(d.label) : '');
      r.icon = r.box.appendChild(makeIcon(spec, d.label, function () { R.button.layout(t); }));
      if (!d.icon) addClass(r.icon, 'ic-mono');
      if (d.onIcon) {
        r.onIcon = r.box.appendChild(makeIcon(d.onIcon, d.label));
        r.onIcon.style.display = 'none';
      }
      r.badge = e.appendChild(el('div', 'k-badge'));
      r.badgeDot = r.badge.appendChild(el('span', 'k-bdot'));
      r.badgeTxt = r.badge.appendChild(el('span', ''));
      r.dot = e.appendChild(el('div', 'k-dot'));
      var txt = e.appendChild(el('div', 'k-txt'));
      r.label = txt.appendChild(el('div', 'k-label', d.label || ''));
      r.sub = txt.appendChild(el('div', 'k-sub', d.sublabel || ''));
      r.bar = e.appendChild(el('div', 'k-bar'));
      if (d.accent) r.bar.style.background = d.accent;
      R.button.setBadge(t, '');
      bindPress(e, function () { trigger(t); });
    },
    setBadge: function (t, st) {
      var r = t.refs;
      var d = t.def;
      var txt = BADGES[st] || '';
      if (!txt && d.badge) txt = d.badge;
      setText(r.badgeTxt, txt);
      show(r.badge, !!txt && !t.compact);
      show(r.badgeDot, st === 'live' || st === 'rec');
      show(r.dot, !txt && (st === 'on' || !!d.dot) && !t.compact);
    },
    layout: function (t) {
      if (!t.pw) return;
      var r = t.refs;
      var compact = !cyber() || t.ph < 92 || t.pw < 92 || !!t.def.compact;
      t.compact = compact;
      t.extra = compact ? 'k-compact' : '';
      var m = Math.min(t.pw, t.ph);
      var hasLabel = !!t.def.label;
      var icSize;
      if (compact) {
        icSize = m * (hasLabel ? 0.4 : 0.56);
        r.box.style.width = r.box.style.height = '';
      } else {
        var boxSize = clamp(m * 0.3, 30, 60);
        icSize = boxSize * 0.62;
        r.box.style.width = r.box.style.height = Math.round(boxSize) + 'px';
      }
      var icons = [r.icon, r.onIcon];
      for (var i = 0; i < icons.length; i++) {
        var ic = icons[i];
        if (!ic) continue;
        var len = ic._len || 1;
        var f = hasClass(ic, 'ic-mono') ? icSize * 0.62 : hasClass(ic, 'ic-txt') && len > 2 ? icSize * (1.7 / len) : icSize;
        ic.style.fontSize = Math.round(f) + 'px';
      }
      var n = Math.max(4, (t.def.label || '').length);
      var lf = compact ? Math.min(m * 0.14, (t.pw * 0.9) / (n * 0.6)) : Math.min(clamp(m * 0.13, 11, 21), (t.pw * 0.86) / (n * 0.62));
      r.label.style.fontSize = Math.max(10, Math.round(lf)) + 'px';
      r.sub.style.fontSize = Math.max(9, Math.round(Math.min(lf * 0.66, 13))) + 'px';
      show(r.sub, !compact && !!t.def.sublabel);
      R.button.update(t);
    },
    update: function (t) {
      var d = t.def;
      var r = t.refs;
      var st = state && state.buttons && d._id in state.buttons ? state.buttons[d._id] || '' : '';
      var cls = st ? 'st-' + st : '';
      if (cls !== t.stateCls) {
        t.stateCls = cls;
        applyClass(t);
      }
      var on = !!st && ' offline disabled preview '.indexOf(' ' + st + ' ') === -1;
      if (r.onIcon) {
        show(r.onIcon, on);
        show(r.icon, !on);
      }
      if (d.onLabel) setText(r.label, on ? d.onLabel : d.label || '');
      if (d.onSublabel) setText(r.sub, on ? d.onSublabel : d.sublabel || '');
      if (d.onColor) t.el.style.background = on ? d.onColor : d.color || '';
      R.button.setBadge(t, st);
    }
  };

  // ---- Reloj ----
  R.clock = {
    create: function (t) {
      var r = t.refs;
      var c = t.el.appendChild(el('div', 'center fill'));
      if (t.def.label) r.label = c.appendChild(el('div', 'clock-label muted', t.def.label));
      r.time = c.appendChild(el('div', 'clock-time'));
      r.date = c.appendChild(el('div', 'clock-date muted'));
      if (t.def.showDate === false) r.date.style.display = 'none';
    },
    secs: function (t) { return t.def.seconds != null ? !!t.def.seconds : cfg.client.showSeconds !== false; },
    layout: function (t) {
      var chars = (R.clock.secs(t) ? 8 : 5) + (cfg.client.hour12 ? 3 : 0);
      var fs = Math.min(t.pw / (chars * 0.62), t.ph * 0.42);
      t.refs.time.style.fontSize = Math.round(fs) + 'px';
      t.refs.date.style.fontSize = Math.round(Math.max(11, Math.min(fs * 0.24, t.pw / 14))) + 'px';
    },
    tick: function (t) {
      var d = wallDate(t.def.tz ? (state && state.zones && state.zones[t.def.tz]) : null);
      setText(t.refs.time, fmtTime(d, R.clock.secs(t)));
      setText(t.refs.date, cyber() ? fmtDateShort(d) : fmtDate(d));
    }
  };

  // ---- Zonas horarias ----
  R.worldclock = {
    create: function (t) {
      var zs = t.def.zones || [];
      t.refs.rows = [];
      widgetHead(t, t.def.label || 'Zonas horarias');
      for (var i = 0; i < zs.length; i++) {
        var row = t.el.appendChild(el('div', 'zrow'));
        var time = row.appendChild(el('span', 'z-time'));
        row.appendChild(el('span', 'z-label', zs[i].label || zs[i].tz));
        var diff = row.appendChild(el('span', 'z-diff muted'));
        t.refs.rows.push({ z: zs[i], time: time, diff: diff });
      }
    },
    tick: function (t) {
      var zones = (state && state.zones) || {};
      var ns = nowServer();
      var homeDay = Math.floor((ns + serverTz * 60000) / 86400000);
      for (var i = 0; i < t.refs.rows.length; i++) {
        var row = t.refs.rows[i];
        var off = zones[row.z.tz];
        if (off == null) {
          setText(row.time, '—');
          continue;
        }
        setText(row.time, fmtTime(wallDate(off), false));
        var dd = Math.floor((ns + off * 60000) / 86400000) - homeDay;
        setText(row.diff, dd > 0 ? 'mañana' : dd < 0 ? 'ayer' : '');
      }
    }
  };

  // ---- Claude: sesión de 5 h ----
  R.claude = {
    create: function (t) {
      var e = t.el;
      var r = t.refs;
      widgetHead(t, t.def.label || 'Claude · sesión 5 h');
      r.big = e.appendChild(el('div', 'big'));
      r.sub = e.appendChild(el('div', 'sub muted hide-s'));
      var m = e.appendChild(el('div', 'meter'));
      r.fill = m.appendChild(el('div', 'meter-fill'));
      r.reset = e.appendChild(el('div', 'line hide-s'));
      r.today = e.appendChild(el('div', 'line muted hide-m'));
      r.split = e.appendChild(el('div', 'line muted hide-m'));
      r.models = e.appendChild(el('div', 'models hide-m'));
      setText(r.big, '…');
    },
    update: function (t) {
      var c = state && state.claude;
      var r = t.refs;
      if (!c) return;
      if (c.loading) { setText(r.big, '…'); setText(r.sub, 'Leyendo registros…'); return; }
      if (!c.available) {
        setText(r.big, '—');
        setText(r.sub, c.error || 'Aún no hay registros de Claude Code');
        r.fill.style.width = '0';
        return;
      }
      var b = c.block;
      var lim = c.blockLimit;
      if (b && b.active) {
        var p = pct(b.total, lim);
        var raw = lim ? (b.total / lim) * 100 : 0;
        setText(r.big, fmtTokens(b.total));
        r.fill.style.width = (lim ? p : 0) + '%';
        r.fill.style.background = levelColor(p);
        var sub = lim ? Math.round(raw) + '% de ' + fmtTokens(lim) + (c.limitIsAuto ? ' (tu máx.)' : '') : 'tokens en esta sesión';
        if (b.rate) sub += ' · ' + fmtTokens(b.rate) + '/min';
        setText(r.sub, sub);
      } else {
        setText(r.big, '0');
        r.fill.style.width = '0';
        setText(r.sub, 'Sin sesión activa');
      }
      var td = c.today;
      var line = 'Hoy ' + fmtTokens(td.total) + ' · ' + td.messages + ' respuestas';
      if (c.hasPricing) line += ' · ' + fmtCost(td.cost);
      setText(r.today, line);
      setText(r.split, 'Entrada ' + fmtTokens(td.input) + ' · Salida ' + fmtTokens(td.output) + ' · Caché ' + fmtTokens(td.cacheRead + td.cacheWrite));
      var key = JSON.stringify(c.models);
      if (r.modelsKey !== key) {
        r.modelsKey = key;
        r.models.innerHTML = '';
        if (t.gh >= 3 || (t.gh >= 2 && t.gw >= 3)) {
          for (var i = 0; i < c.models.length && i < 3; i++) {
            var row = el('div', 'mdl');
            row.appendChild(el('span', 'mdl-v', fmtTokens(c.models[i].total)));
            row.appendChild(document.createTextNode(c.models[i].model));
            r.models.appendChild(row);
          }
        }
      }
      R.claude.tick(t);
    },
    tick: function (t) {
      var c = state && state.claude;
      if (!c || !c.available) return;
      var b = c.block;
      if (b && b.active) setText(t.refs.reset, 'Se reinicia en ' + fmtDur(b.end - nowServer()) + ' · ' + fmtTime(wallDate(null, b.end), false));
      else setText(t.refs.reset, c.lastActivity ? 'Última actividad ' + fmtAgo(c.lastActivity) : '');
    }
  };

  // ---- Claude: últimos 7 días ----
  R.claudeweek = {
    create: function (t) {
      var r = t.refs;
      var h = widgetHead(t, t.def.label || 'Últimos 7 días');
      r.right = h.right;
      r.bars = t.el.appendChild(el('div', 'wk-bars'));
      r.days = t.el.appendChild(el('div', 'wk-days muted'));
      r.cols = [];
      var w = 100 / 7;
      for (var i = 0; i < 7; i++) {
        var col = r.bars.appendChild(el('div', 'wk-col'));
        col.style.left = (i * w).toFixed(3) + '%';
        col.style.width = w.toFixed(3) + '%';
        var bar = col.appendChild(el('div', 'wk-bar' + (i < 6 ? ' old' : '')));
        var val = col.appendChild(el('div', 'wk-val muted'));
        var day = r.days.appendChild(el('div', 'wk-day'));
        day.style.left = (i * w).toFixed(3) + '%';
        day.style.width = w.toFixed(3) + '%';
        r.cols.push({ bar: bar, val: val, day: day });
      }
    },
    update: function (t) {
      var c = state && state.claude;
      var r = t.refs;
      if (!c || !c.week) return;
      var metric = t.def.metric || 'total';
      var max = 0;
      var i;
      for (i = 0; i < c.week.length; i++) max = Math.max(max, c.week[i][metric] || 0);
      for (i = 0; i < 7 && i < c.week.length; i++) {
        var d = c.week[i];
        var v = d[metric] || 0;
        var h = max ? (v / max) * 80 : 0;
        r.cols[i].bar.style.height = h.toFixed(1) + '%';
        r.cols[i].val.style.bottom = (h + 2).toFixed(1) + '%';
        setText(r.cols[i].val, v ? (metric === 'cost' ? fmtCost(v) : fmtTokens(v)) : '');
        setText(r.cols[i].day, i === 6 ? 'hoy' : DAYS_SHORT[d.wd]);
      }
      var m = c.month || {};
      setText(r.right, 'Mes ' + (metric === 'cost' ? fmtCost(m.cost || 0) : fmtTokens(m[metric] || 0)));
    }
  };

  // ---- Clima ----
  R.weather = {
    create: function (t) {
      var r = t.refs;
      var h = widgetHead(t, '');
      r.name = h.title;
      r.right = h.right;
      var main = t.el.appendChild(el('div', 'wx-main'));
      r.temp = main.appendChild(el('span', 'wx-temp', '…'));
      r.icon = main.appendChild(el('span', 'wx-icon'));
      r.desc = t.el.appendChild(el('div', 'line hide-s'));
      r.range = t.el.appendChild(el('div', 'line muted hide-s'));
      r.extra = t.el.appendChild(el('div', 'line muted hide-m'));
      r.days = t.el.appendChild(el('div', 'wx-days hide-m'));
    },
    update: function (t) {
      var w = state && state.weather;
      var r = t.refs;
      if (!w) return;
      setText(r.name, t.def.label || w.name || 'Clima');
      if (w.error) {
        setText(r.icon, '');
        setText(r.temp, '—');
        setText(r.desc, w.error);
        return;
      }
      setText(r.icon, w.icon);
      setText(r.temp, w.temp + '°');
      setText(r.right, (w.text || '').toUpperCase());
      setText(r.desc, w.text + (w.stale ? ' (sin actualizar)' : ''));
      var d0 = w.daily && w.daily[0];
      setText(r.range, d0 ? 'Máx ' + d0.max + '° · Mín ' + d0.min + '°' + (d0.rain != null ? ' · Lluvia ' + d0.rain + '%' : '') : '');
      setText(r.extra, 'H: ' + w.humidity + '% · ' + w.wind + ' km/h · Sensación ' + w.feels + '°');
      var key = JSON.stringify(w.daily);
      if (r.daysKey !== key && w.daily) {
        r.daysKey = key;
        r.days.innerHTML = '';
        for (var i = 1; i < w.daily.length && i < 4; i++) {
          var d = w.daily[i];
          var c = el('div', 'wx-day');
          c.appendChild(el('div', 'muted', DAYS_SHORT[d.wd]));
          c.appendChild(el('div', 'wx-dicon', d.icon));
          c.appendChild(el('div', '', d.max + '° / ' + d.min + '°'));
          r.days.appendChild(c);
        }
      }
    }
  };

  // ---- Sistema ----
  function meterRow(parent, label, icon) {
    var row = parent.appendChild(el('div', 'mrow'));
    var top = row.appendChild(el('div', 'mrow-top'));
    var val = top.appendChild(el('span', 'mrow-val'));
    if (icon) top.appendChild(msIcon(icon, 'mrow-ic'));
    top.appendChild(el('span', 'mrow-lab', label));
    var m = row.appendChild(el('div', 'meter'));
    var fill = m.appendChild(el('div', 'meter-fill'));
    return { row: row, val: val, fill: fill };
  }
  R.system = {
    create: function (t) {
      var r = t.refs;
      r.head = widgetHead(t, t.def.label || 'Sistema').title;
      r.cpu = meterRow(t.el, 'CPU', 'memory');
      r.mem = meterRow(t.el, 'MEMORIA', 'storage');
      r.bat = meterRow(t.el, 'BATERÍA', 'battery_full');
      r.foot = t.el.appendChild(el('div', 'line muted hide-m'));
    },
    update: function (t) {
      var s = state && state.system;
      var r = t.refs;
      if (!s) return;
      if (!t.def.label) setText(r.head, s.host);
      var cpu = s.cpu == null ? 0 : s.cpu;
      setText(r.cpu.val, s.cpu == null ? '…' : cpu + '% · ' + s.cores + ' núcleos');
      r.cpu.fill.style.width = cpu + '%';
      r.cpu.fill.style.background = levelColor(cpu);
      setText(r.mem.val, fmtBytes(s.mem.used) + ' / ' + fmtBytes(s.mem.total));
      r.mem.fill.style.width = s.mem.pct + '%';
      r.mem.fill.style.background = s.mem.pct >= 90 ? cfg.theme.danger : cfg.theme.secondary;
      if (s.battery) {
        show(r.bat.row, true);
        var b = s.battery;
        setText(r.bat.val, (b.charging ? '⚡ ' : '') + b.pct + '%' + (b.remaining && !b.charging ? ' · ' + b.remaining : ''));
        r.bat.fill.style.width = b.pct + '%';
        r.bat.fill.style.background = b.pct <= 15 ? cfg.theme.danger : b.pct <= 30 ? cfg.theme.warn : cfg.theme.ok;
      } else {
        show(r.bat.row, false);
      }
      var up = s.uptime;
      var days = Math.floor(up / 86400);
      var hrs = Math.floor((up % 86400) / 3600);
      setText(r.foot, 'Encendido ' + (days ? days + ' d ' : '') + hrs + ' h · carga ' + s.load);
    }
  };

  // ---- Reproductor ----
  R.media = {
    create: function (t) {
      var r = t.refs;
      r.head = widgetHead(t, 'Reproduciendo').title;
      r.title = t.el.appendChild(el('div', 'md-title', '—'));
      r.artist = t.el.appendChild(el('div', 'md-artist muted hide-s'));
      var ctr = t.el.appendChild(el('div', 'md-ctrls'));
      var cmds = [['previous', 'skip_previous', '◀◀'], ['playpause', 'play_arrow', '▶'], ['next', 'skip_next', '▶▶']];
      for (var i = 0; i < 3; i++) {
        (function (i) {
          var b = ctr.appendChild(el('div', 'md-btn'));
          b.appendChild(MI[cmds[i][1]] ? msIcon(cmds[i][1]) : document.createTextNode(cmds[i][2]));
          b.style.left = i * 34.5 + '%';
          bindPress(b, function () { runAction('media:' + cmds[i][0], b, { toast: false }); });
          if (i === 1) r.play = b;
        })(i);
      }
    },
    update: function (t) {
      var m = state && state.media;
      var r = t.refs;
      if (!m) return;
      var playing = m.state === 'playing';
      if (r.playing !== playing && MI.pause) {
        r.playing = playing;
        r.play.innerHTML = '';
        r.play.appendChild(msIcon(playing ? 'pause' : 'play_arrow'));
      }
      if (m.state === 'off' || !m.app) {
        setText(r.head, 'Reproductor');
        setText(r.title, m.error || 'Nada sonando');
        setText(r.artist, 'Abre Spotify o Música');
        return;
      }
      setText(r.head, m.app + (m.state === 'paused' ? ' · en pausa' : ''));
      setText(r.title, m.title || (m.state === 'stopped' ? 'Detenido' : '—'));
      setText(r.artist, m.artist || '');
    }
  };

  // ---- Texto libre ----
  R.text = {
    create: function (t) {
      var c = t.el.appendChild(el('div', 'center fill'));
      var txt = c.appendChild(el('div', 'txt', t.def.text || ''));
      txt.style.textAlign = t.def.align || 'center';
      if (t.def.fontSize) txt.style.fontSize = t.def.fontSize + 'em';
    }
  };

  // ===================== OBS =====================
  /** Carga una captura de OBS en segundo plano y la pone de fondo del nodo (sin parpadeo). */
  function loadShot(node, source, width) {
    if (!source || node._loading) return;
    node._loading = true;
    var img = new Image();
    var url = '/api/obs/shot?source=' + encodeURIComponent(source) + '&w=' + width + pinQ() + '&_=' + Date.now();
    img.onload = function () {
      node._loading = false;
      node._shotAt = Date.now();
      node.style.backgroundImage = 'url("' + url + '")';
    };
    img.onerror = function () {
      node._loading = false;
      node._shotAt = Date.now();
    };
    img.src = url;
  }

  // ---- ON AIR / estado ----
  R.obs = {
    create: function (t) {
      var r = t.refs;
      var top = t.el.appendChild(el('div', 'air-top'));
      var right = top.appendChild(el('span', 'air-right'));
      r.rec = right.appendChild(el('span', 'rec-chip'));
      r.right = right.appendChild(el('span', 'air-plat'));
      if (t.def.platforms) {
        r.right.appendChild(msIcon('podcasts'));
        r.right.appendChild(el('span', '', ' ' + t.def.platforms.toUpperCase()));
      }
      r.dotEl = top.appendChild(el('span', 'air-dot'));
      r.title = top.appendChild(el('span', 'air-title', 'OFF AIR'));
      r.timer = top.appendChild(el('span', 'air-timer'));
      var box = t.el.appendChild(el('div', 'on-air-box hide-s'));
      var cells = [['FPS', 'v-ok'], ['BITRATE', 'v-accent'], ['DROPPED', '']];
      r.cells = [];
      for (var i = 0; i < 3; i++) {
        var c = box.appendChild(el('div', 'oa-cell'));
        c.appendChild(el('div', 'oa-k', cells[i][0]));
        r.cells.push(c.appendChild(el('div', 'oa-v ' + cells[i][1], '—')));
      }
      r.scene = t.el.appendChild(el('div', 'line hide-m air-scene'));
      r.extra = t.el.appendChild(el('div', 'line muted hide-m'));
    },
    update: function (t) {
      var o = obsState();
      var r = t.refs;
      if (!o) return;
      if (obsOffline(o)) {
        setText(r.title, 'OBS OFF');
        setText(r.timer, '');
        setClass(r.dotEl, 'air-dot');
        show(r.rec, false);
        setText(r.scene, o.error || 'Abre OBS y activa el servidor WebSocket');
        setText(r.extra, 'Herramientas → Ajustes del servidor WebSocket');
        for (var k = 0; k < 3; k++) setText(r.cells[k], '—');
        return;
      }
      var st = o.stats;
      setText(r.cells[0], st ? st.fps.toFixed(1) + (t.pw > 420 && !st.renderSkipped ? ' STABLE' : '') : '—');
      setText(r.cells[1], (o.stream.active ? o.stream.kbps : o.record.active ? o.record.kbps : 0) + ' kbps');
      var drop = o.stream.active && o.stream.total ? (o.stream.skipped / o.stream.total) * 100 : 0;
      setText(r.cells[2], (o.stream.active ? o.stream.skipped : 0) + ' (' + drop.toFixed(1) + '%)');
      r.cells[2].className = 'oa-v' + (drop >= 1 ? ' v-danger' : drop > 0.2 ? ' v-warn' : '');
      setText(r.scene, (o.studio ? 'PGM ' : 'ESCENA ') + (o.program || '—') + (o.studio && o.preview ? '  ·  PVW ' + o.preview : ''));
      var ex = [];
      if (st) ex.push('CPU ' + st.cpu + '% · render ' + st.frameTime + ' ms');
      if (o.virtualcam) ex.push('CÁM. VIRTUAL');
      if (o.replay) ex.push('REPLAY');
      setText(r.extra, ex.join(' · '));
      R.obs.tick(t);
    },
    tick: function (t) {
      var o = obsState();
      var r = t.refs;
      if (obsOffline(o)) return;
      var live = o.stream.active;
      setText(r.title, live ? 'ON AIR' : 'OFF AIR');
      setText(r.timer, live ? fmtTimecode(outElapsed(o.stream, true)) : '');
      show(r.right, !!t.def.platforms && t.pw > 440);
      setClass(r.dotEl, 'air-dot' + (live ? ' on' : ''));
      show(r.rec, o.record.active);
      if (o.record.active) {
        var wide = t.pw > 340 || !live;
        setText(r.rec, (o.record.paused ? 'PAUSA' : 'REC') + (wide ? ' ' + fmtTimecode(outElapsed(o.record, !o.record.paused)) : ''));
      }
    }
  };

  // ---- Scene router (escenas de OBS, generadas solas) ----
  R.obsscenes = {
    create: function (t) {
      var r = t.refs;
      var h = widgetHead(t, t.def.label || 'OBS Scene Router');
      r.title = h.title;
      r.right = h.right;
      r.trans = h.head.insertBefore(el('span', 'w-head-right obs-trans', 'TRANSICIÓN ▶'), h.right);
      r.trans.style.display = 'none';
      bindPress(r.trans, function () { runAction('obs', r.trans, { toast: false }, { command: 'transition' }); });
      r.box = t.el.appendChild(el('div', 'sc-box'));
      r.msg = t.el.appendChild(el('div', 'line muted'));
      r.cells = [];
      r.rr = 0;
    },
    list: function (t, o) {
      var only = t.def.scenes;
      var ex = t.def.exclude || [];
      var out = [];
      var src = only && only.length ? only : o.scenes;
      for (var i = 0; i < src.length; i++) {
        if (ex.indexOf(src[i]) !== -1) continue;
        if (only && only.length && o.scenes.indexOf(src[i]) === -1) continue;
        out.push(src[i]);
      }
      return out;
    },
    update: function (t) {
      var o = obsState();
      var r = t.refs;
      if (!o) return;
      if (obsOffline(o)) {
        show(r.box, false);
        setText(r.msg, 'OBS desconectado' + (o.error ? ': ' + o.error : ''));
        show(r.trans, false);
        setText(r.right, '');
        return;
      }
      show(r.box, true);
      setText(r.msg, '');
      var names = R.obsscenes.list(t, o);
      var key = names.join('\u0001');
      if (r.key !== key) {
        r.key = key;
        r.box.innerHTML = '';
        r.cells = [];
        for (var i = 0; i < names.length; i++) {
          (function (name) {
            var c = r.box.appendChild(el('div', 'sc'));
            var txt = c.appendChild(el('div', 'sc-txt'));
            var lab = txt.appendChild(el('div', 'sc-name', name));
            var sub = txt.appendChild(el('div', 'sc-sub', 'STANDBY'));
            var badge = c.appendChild(el('div', 'sc-badge'));
            c.appendChild(el('div', 'sc-bar'));
            var cell = { name: name, el: c, lab: lab, sub: sub, txt: txt, badge: badge };
            bindPress(c, function () {
              runAction('obs', c, { toast: false }, { command: 'scene', scene: name });
            });
            r.cells.push(cell);
          })(names[i]);
        }
        R.obsscenes.layout(t);
      }
      show(r.trans, !!o.studio);
      r.trans.className = 'w-head-right obs-trans' + (o.studio && o.preview && o.preview !== o.program ? ' on' : '');
      setText(r.right, o.studio ? '' : names.length + ' ESCENAS');
      for (var j = 0; j < r.cells.length; j++) {
        var cl = r.cells[j];
        var pgm = cl.name === o.program;
        var pvw = o.studio && cl.name === o.preview && !pgm;
        var want = 'sc' + (pgm ? ' pgm' : pvw ? ' pvw' : '') + (r.thumbs ? ' thumb' : '');
        if (hasClass(cl.el, 'pressed')) want += ' pressed';
        setClass(cl.el, want);
        setText(cl.sub, pgm ? 'ACTIVA' : pvw ? 'LISTA' : 'STANDBY');
        setText(cl.badge, pgm ? 'PGM' : pvw ? 'PVW' : '');
        show(cl.badge, r.thumbs && (pgm || pvw));
      }
    },
    layout: function (t) {
      var r = t.refs;
      if (!t.pw) return;
      var f = t.base_font;
      var padd = 0.75 * f;
      var top = 2.2 * f;
      var bw = t.pw - 2 * padd;
      var bh = t.ph - top - padd;
      var s = r.box.style;
      s.left = padd + 'px';
      s.top = top + 'px';
      s.width = bw + 'px';
      s.height = bh + 'px';
      var n = r.cells.length;
      if (!n) return;
      var gap = Math.max(4, Math.round(f * 0.45));
      var cols = t.def.columns || 0;
      if (!cols) {
        var best = 0;
        for (var c = 1; c <= n; c++) {
          var rows = Math.ceil(n / c);
          var cw0 = (bw - gap * (c - 1)) / c;
          var ch0 = (bh - gap * (rows - 1)) / rows;
          var score = Math.min(cw0, ch0 * 1.7);
          if (score > best) { best = score; cols = c; }
        }
      }
      var nrows = Math.ceil(n / cols);
      var cellW = (bw - gap * (cols - 1)) / cols;
      var cellH = (bh - gap * (nrows - 1)) / nrows;
      var thumbs = t.def.thumbnails !== false && cellH >= 64 && cellW >= 90;
      r.thumbs = thumbs;
      r.thumbW = Math.min(480, Math.round((cellW * 1.4) / 16) * 16);
      var fs = Math.max(11, Math.min(cellH * (thumbs ? 0.14 : 0.26), cellW / 8));
      for (var i = 0; i < n; i++) {
        var cs = r.cells[i].el.style;
        cs.left = Math.round((i % cols) * (cellW + gap)) + 'px';
        cs.top = Math.round(Math.floor(i / cols) * (cellH + gap)) + 'px';
        cs.width = Math.round(cellW) + 'px';
        cs.height = Math.round(cellH) + 'px';
        cs.fontSize = Math.round(fs) + 'px';
        if (!thumbs) cs.backgroundImage = 'none';
      }
      R.obsscenes.update(t);
    },
    tick: function (t) {
      var o = obsState();
      var r = t.refs;
      if (!r.thumbs || obsOffline(o) || !r.cells.length) return;
      var every = (t.def.thumbSeconds || 2) * 1000;
      var now = Date.now();
      for (var i = 0; i < r.cells.length; i++) {
        var c = r.cells[i];
        if ((c.name === o.program || c.name === o.preview) && now - (c.el._shotAt || 0) >= every) loadShot(c.el, c.name, r.thumbW);
      }
      r.rr = (r.rr + 1) % r.cells.length;
      var other = r.cells[r.rr];
      if (now - (other.el._shotAt || 0) >= every) loadShot(other.el, other.name, r.thumbW);
    }
  };

  // ---- Vista en vivo del programa (y vista previa en Studio Mode) ----
  R.obspreview = {
    create: function (t) {
      var r = t.refs;
      r.views = [];
      for (var i = 0; i < 2; i++) {
        var v = t.el.appendChild(el('div', 'pv'));
        var lab = v.appendChild(el('div', 'pv-label'));
        r.views.push({ el: v, lab: lab });
      }
      r.msg = t.el.appendChild(el('div', 'pv-msg muted'));
    },
    layout: function (t) {
      var r = t.refs;
      var o = obsState();
      if (!t.pw) return;
      var split = !!(o && o.studio && t.def.showPreview !== false);
      var ar = ((o && o.canvas && o.canvas.w) || 16) / ((o && o.canvas && o.canvas.h) || 9);
      var padd = 6;
      var aw = t.pw - padd * 2;
      var ah = t.ph - padd * 2;
      var n = split ? 2 : 1;
      var side = split && aw / ah > ar * 1.1;
      var slotW = side ? (aw - padd) / 2 : aw;
      var slotH = split && !side ? (ah - padd) / 2 : ah;
      var w = Math.min(slotW, slotH * ar);
      var h = w / ar;
      for (var i = 0; i < 2; i++) {
        var v = r.views[i];
        v.el.style.display = i < n ? '' : 'none';
        v.el.style.left = Math.round(padd + (side ? i * (slotW + padd) : 0) + (slotW - w) / 2) + 'px';
        v.el.style.top = Math.round(padd + (split && !side ? i * (slotH + padd) : 0) + (slotH - h) / 2) + 'px';
        v.el.style.width = Math.round(w) + 'px';
        v.el.style.height = Math.round(h) + 'px';
      }
      r.split = split;
      r.shotW = Math.min(1280, Math.round((w * Math.min(2, window.devicePixelRatio || 1)) / 16) * 16);
    },
    update: function (t) {
      var o = obsState();
      var r = t.refs;
      if (!o) return;
      var split = !!(o.studio && t.def.showPreview !== false);
      if (split !== r.split) R.obspreview.layout(t);
      if (obsOffline(o)) {
        setText(r.msg, 'OBS desconectado');
        show(r.views[0].el, false);
        show(r.views[1].el, false);
        r.wasOff = true;
        return;
      }
      if (r.wasOff) {
        r.wasOff = false;
        R.obspreview.layout(t);
      }
      setText(r.msg, '');
      setText(r.views[0].lab, (split ? 'PGM · ' : 'PROGRAM · ') + (o.program || ''));
      setText(r.views[1].lab, 'PVW · ' + (o.preview || ''));
      r.views[0].lab.className = 'pv-label' + (split ? ' b-pgm' : '');
      r.views[1].lab.className = 'pv-label b-pvw';
    },
    tick: function (t) {
      var o = obsState();
      var r = t.refs;
      if (obsOffline(o)) return;
      var every = (t.def.interval || 1.5) * 1000;
      var now = Date.now();
      if (now - (r.views[0].el._shotAt || 0) >= every) loadShot(r.views[0].el, o.program, r.shotW);
      if (r.split && o.preview && now - (r.views[1].el._shotAt || 0) >= every) loadShot(r.views[1].el, o.preview, r.shotW);
    }
  };

  // ---- Mezclador de audio de OBS ----
  // Fader: 0..1 ↔ -60..+6 dB (abajo del todo = -∞)
  function dbPos(db) {
    if (db == null || db <= -60) return 0;
    return clamp((db + 60) / 66, 0, 1);
  }
  function posDb(p) {
    if (p <= 0.004) return -100;
    return Math.round((p * 66 - 60) * 10) / 10;
  }
  function allInputsMuted(o) {
    if (!o.inputs.length) return false;
    for (var i = 0; i < o.inputs.length; i++) if (!o.inputs[i].muted) return false;
    return true;
  }
  function mixerInputs(t, o) {
    var want = t.def.inputs;
    var list = [];
    for (var i = 0; i < o.inputs.length; i++) {
      if (!want || !want.length || want.indexOf(o.inputs[i].name) !== -1) list.push(o.inputs[i]);
    }
    if (want && want.length) list.sort(function (a, b) { return want.indexOf(a.name) - want.indexOf(b.name); });
    return list;
  }

  R.obsmixer = {
    create: function (t) {
      var r = t.refs;
      var h = widgetHead(t, t.def.label || 'Audio Mixer');
      r.all = h.head.insertBefore(el('span', 'w-head-right mix-btn mix-all', 'MUTE ALL'), h.right);
      bindPress(r.all, function () {
        var o = obsState();
        var allMuted = o ? allInputsMuted(o) : false;
        runAction('obs', r.all, { toast: true }, { command: 'muteall', mute: !allMuted });
      });
      r.list = t.el.appendChild(el('div', 'mx-list'));
      r.rows = [];
    },
    mode: function (t, n) {
      if (t.def.style === 'rows' || !cyber()) return 'rows';
      if (t.def.style === 'faders') return 'faders';
      var stripW = (t.pw - 1.5 * t.base_font) / Math.max(1, n);
      return t.ph >= 190 && stripW >= 58 ? 'faders' : 'rows';
    },
    update: function (t) {
      var o = obsState();
      var r = t.refs;
      if (!o) return;
      if (obsOffline(o)) {
        r.list.innerHTML = '';
        r.rows = [];
        r.key = '';
        r.list.appendChild(el('div', 'line muted', 'OBS desconectado'));
        show(r.all, false);
        return;
      }
      show(r.all, true);
      var all = allInputsMuted(o);
      setText(r.all, all ? 'UNMUTE ALL' : 'MUTE ALL');
      setClass(r.all, 'w-head-right mix-btn mix-all' + (all ? ' on' : ''));
      var list = mixerInputs(t, o);
      var mode = R.obsmixer.mode(t, list.length);
      var key = mode + '|' + list.map(function (x) {
        return x.name + ':' + (x.filters || []).map(function (f) { return f.name; }).join(',');
      }).join('\u0001');
      if (r.key !== key) {
        r.key = key;
        r.mode = mode;
        r.list.innerHTML = '';
        r.rows = [];
        if (!list.length) r.list.appendChild(el('div', 'line muted', 'Sin fuentes de audio'));
        for (var j = 0; j < list.length; j++) {
          r.rows.push(mode === 'faders' ? R.obsmixer.makeStrip(t, list[j]) : R.obsmixer.makeRow(t, list[j]));
          r.rows[j].inp = list[j];
        }
        R.obsmixer.layout(t);
      }
      for (var k = 0; k < r.rows.length; k++) {
        var rw = r.rows[k];
        if (!list[k]) continue;
        rw.inp = list[k];
        if (r.mode === 'faders') R.obsmixer.paintStrip(rw);
        else R.obsmixer.paintRow(rw);
      }
    },
    // -- tiras verticales --
    makeStrip: function (t, inp) {
      var r = t.refs;
      var name = inp.name;
      var s = { name: name, chipEls: [] };
      s.el = r.list.appendChild(el('div', 'ms-strip'));
      s.nameEl = s.el.appendChild(el('div', 'ms-name', name.toUpperCase()));
      s.chips = s.el.appendChild(el('div', 'ms-chips'));
      var fl = (inp.filters || []).slice(0, t.def.maxFilters || 3);
      for (var i = 0; i < fl.length; i++) {
        (function (fname) {
          var c = s.chips.appendChild(el('div', 'ms-chip', fname.toUpperCase()));
          bindPress(c, function () { runAction('obs', c, { toast: false }, { command: 'filter', source: name, filter: fname }); });
          s.chipEls.push({ name: fname, el: c });
        })(fl[i].name);
      }
      s.fader = s.el.appendChild(el('div', 'ms-fader'));
      s.meter = s.fader.appendChild(el('div', 'ms-meter'));
      s.meterFill = s.meter.appendChild(el('div', 'ms-meter-fill'));
      s.meterFill.appendChild(el('div', 'lvl-grad'));
      s.groove = s.fader.appendChild(el('div', 'ms-groove'));
      s.trackFill = s.groove.appendChild(el('div', 'ms-track-fill'));
      s.thumb = s.fader.appendChild(el('div', 'ms-thumb'));
      s.thumb.appendChild(el('div', 'ms-thumb-line'));
      s.dbEl = s.thumb.appendChild(el('div', 'ms-db'));
      s.btns = s.el.appendChild(el('div', 'ms-btns'));
      s.mute = s.btns.appendChild(el('div', 'ms-mute', 'MUTE'));
      s.mon = s.btns.appendChild(el('div', 'ms-mon'));
      s.mon.appendChild(msIcon('headphones'));
      bindPress(s.mute, function () { runAction('obs', s.mute, { toast: false }, { command: 'mute', input: name }); });
      bindPress(s.mon, function () { runAction('obs', s.mon, { toast: false }, { command: 'monitor', input: name }); });
      var lastSent = 0;
      var sendTimer = null;
      function send(db) {
        lastSent = Date.now();
        api('POST', '/api/action', { id: 'obs', version: version, obs: { command: 'volume', input: name, set: db } }, function () {});
      }
      bindDrag(s.fader, function () { return s.thumbH || 30; }, function (p) {
        var db = posDb(p);
        s.localDb = db;
        s.localUntil = Date.now() + 1800;
        R.obsmixer.placeThumb(s, p, db);
        clearTimeout(sendTimer);
        if (Date.now() - lastSent > 140) send(db);
        else sendTimer = setTimeout(function () { send(s.localDb); }, 150);
      }, function () {
        clearTimeout(sendTimer);
        send(s.localDb);
        s.localUntil = Date.now() + 1500;
        pollSoon(600);
      });
      return s;
    },
    placeThumb: function (s, p, db) {
      if (!s.faderH) return;
      var travel = s.faderH - s.thumbH;
      s.thumb.style.top = Math.round((1 - p) * travel) + 'px';
      s.trackFill.style.height = (p * 100).toFixed(1) + '%';
      setText(s.dbEl, fmtDb(db));
    },
    paintStrip: function (s) {
      var inp = s.inp;
      var db = s.localUntil && Date.now() < s.localUntil ? s.localDb : inp.db;
      R.obsmixer.placeThumb(s, dbPos(db), db);
      setClass(s.el, 'ms-strip' + (inp.muted ? ' muted' : ''));
      setClass(s.mon, 'ms-mon' + (inp.monitor && inp.monitor !== 'OBS_MONITORING_TYPE_NONE' ? ' on' : ''));
      for (var i = 0; i < s.chipEls.length; i++) {
        var c = s.chipEls[i];
        var f = null;
        for (var j = 0; j < (inp.filters || []).length; j++) if (inp.filters[j].name === c.name) f = inp.filters[j];
        setClass(c.el, 'ms-chip' + (f && f.enabled ? ' on' : ''));
      }
    },
    // -- filas compactas --
    makeRow: function (t, inp) {
      var r = t.refs;
      var name = inp.name;
      var wide = t.gw >= 3 || (t.gw >= 2 && t.pw > 300);
      var row = r.list.appendChild(el('div', 'mx-row' + (wide ? ' wide' : '')));
      var mute = row.appendChild(el('div', 'mx-mute'));
      var main = row.appendChild(el('div', 'mx-main'));
      var top = main.appendChild(el('div', 'mx-top'));
      var db = top.appendChild(el('span', 'mx-db muted'));
      top.appendChild(el('span', 'mx-name', name));
      var m = main.appendChild(el('div', 'meter mx-meter'));
      var lvl = m.appendChild(el('div', 'mx-lvl'));
      lvl.appendChild(el('div', 'lvl-grad-h'));
      var fill = m.appendChild(el('div', 'meter-fill mx-vol'));
      bindPress(mute, function () { runAction('obs', mute, { toast: false }, { command: 'mute', input: name }); });
      if (wide) {
        var minus = row.appendChild(el('div', 'mx-btn mx-minus', '−'));
        var plus = row.appendChild(el('div', 'mx-btn mx-plus', '+'));
        bindPress(minus, function () { runAction('obs', minus, { toast: false }, { command: 'volume', input: name, change: -3 }); });
        bindPress(plus, function () { runAction('obs', plus, { toast: false }, { command: 'volume', input: name, change: 3 }); });
      }
      return { name: name, row: row, mute: mute, db: db, fill: fill, lvl: lvl, wide: wide, isRow: true };
    },
    paintRow: function (rw) {
      var inp = rw.inp;
      setClass(rw.row, 'mx-row' + (rw.wide ? ' wide' : '') + (inp.muted ? ' muted' : ''));
      if (rw.mutedState !== inp.muted) {
        rw.mutedState = inp.muted;
        rw.mute.innerHTML = '';
        rw.mute.appendChild(MI.volume_up ? msIcon(inp.muted ? 'volume_off' : 'volume_up') : document.createTextNode(inp.muted ? '🔇' : '🔊'));
      }
      setText(rw.db, fmtDb(inp.db) + ' dB');
      rw.fill.style.width = (dbPos(inp.db) * 100).toFixed(1) + '%';
    },
    layout: function (t) {
      var r = t.refs;
      if (!t.pw || !r.rows.length) return;
      var f = t.base_font;
      if (r.mode === 'faders') {
        var padd = 0.75 * f;
        var top = 0;
        var bw = r.list.offsetWidth || t.pw - 2 * padd;
        var bh = t.ph - (r.list.offsetTop || 2.3 * f) - padd;
        padd = 0;
        var n = r.rows.length;
        var gap = Math.max(4, f * 0.5);
        var sw = (bw - gap * (n - 1)) / n;
        var fs = clamp(Math.min(sw / 6.5, f), 9, 16);
        var maxChips = 0;
        for (var c = 0; c < n; c++) maxChips = Math.max(maxChips, r.rows[c].chipEls.length);
        var nameH = fs * 2.2;
        var chipH = maxChips && bh > 250 ? fs * 1.9 * maxChips : 0;
        var btnH = fs * 2.6;
        for (var i = 0; i < n; i++) {
          var s = r.rows[i];
          var es = s.el.style;
          es.left = Math.round(padd + i * (sw + gap)) + 'px';
          es.top = Math.round(top) + 'px';
          es.width = Math.round(sw) + 'px';
          es.height = Math.round(bh) + 'px';
          es.fontSize = fs + 'px';
          s.nameEl.style.height = nameH + 'px';
          s.nameEl.style.lineHeight = nameH + 'px';
          show(s.chips, chipH > 0);
          s.chips.style.top = nameH + 'px';
          s.chips.style.height = chipH + 'px';
          s.faderH = Math.max(40, bh - nameH - chipH - btnH - fs * 1.4);
          s.thumbH = Math.min(fs * 2.4, s.faderH / 3);
          s.fader.style.top = nameH + chipH + fs * 0.5 + 'px';
          s.fader.style.height = s.faderH + 'px';
          s.thumb.style.height = s.thumbH + 'px';
          s.btns.style.height = btnH + 'px';
          if (s.inp) R.obsmixer.paintStrip(s);
        }
      } else {
        var avail = t.ph - 2.6 * f;
        var need = r.rows.length * 3.0 * f;
        r.list.style.fontSize = need > avail ? Math.max(0.55, avail / need).toFixed(3) + 'em' : '';
      }
    },
    levels: function (t) {
      var r = t.refs;
      if (t.def.meters === false) return;
      for (var i = 0; i < r.rows.length; i++) {
        var rw = r.rows[i];
        var p = dbPos(levelOf(rw.name)) * 100;
        if (rw.isRow) rw.lvl.style.width = p.toFixed(1) + '%';
        else rw.meterFill.style.height = p.toFixed(1) + '%';
      }
    }
  };

  // ---- Master out (medidores L/R segmentados) ----
  R.obsmaster = {
    create: function (t) {
      var r = t.refs;
      var h = widgetHead(t, t.def.label || 'Master out OBS');
      r.right = h.right;
      r.rows = [];
      var labels = ['L', 'R'];
      for (var i = 0; i < 2; i++) {
        var row = t.el.appendChild(el('div', 'seg-row'));
        row.appendChild(el('span', 'seg-lab muted', labels[i]));
        var segs = row.appendChild(el('div', 'segs'));
        var list = [];
        for (var k = 0; k < 18; k++) {
          var sg = segs.appendChild(el('span', 'seg'));
          sg.style.left = ((k * 100) / 18).toFixed(3) + '%';
          list.push(sg);
        }
        r.rows.push(list);
      }
      r.foot = t.el.appendChild(el('div', 'seg-foot muted hide-m'));
    },
    update: function (t) {
      var o = obsState();
      var r = t.refs;
      if (!o) return;
      if (t.def.filtersOf) {
        var inp = null;
        for (var i = 0; i < o.inputs.length; i++) if (o.inputs[i].name === t.def.filtersOf) inp = o.inputs[i];
        var parts = [];
        if (inp) for (var j = 0; j < (inp.filters || []).length; j++) parts.push(inp.filters[j].name.toUpperCase() + ': ' + (inp.filters[j].enabled ? 'ON' : 'OFF'));
        setText(r.foot, parts.length ? parts.join(' · ') : (t.def.filtersOf + ': sin filtros').toUpperCase());
      } else {
        setText(r.foot, obsOffline(o) ? 'OBS desconectado' : 'PEAK APROX. DE LAS FUENTES ACTIVAS');
      }
    },
    levels: function (t) {
      var r = t.refs;
      var m = (levels && levels.master) || [-100, -100];
      setText(r.right, fmtDb(Math.max(m[0], m[1])) + ' dB · L/R PEAK');
      for (var i = 0; i < 2; i++) {
        var lit = Math.round(dbPos(m[i]) * 18);
        for (var k = 0; k < 18; k++) {
          var zone = k < 11 ? 's0' : k < 14 ? 's1' : k < 17 ? 's2' : 's3';
          setClass(r.rows[i][k], 'seg ' + zone + (k < lit ? ' on' : ''));
        }
      }
    }
  };

  // ---- Perfiles ----
  R.profiles = {
    create: function (t) {
      var r = t.refs;
      var h = widgetHead(t, t.def.label || 'Gestión de perfiles');
      r.right = h.right;
      r.box = t.el.appendChild(el('div', 'pf-box'));
      r.cards = [];
      for (var i = 0; i < cfg.profiles.length; i++) {
        (function (i) {
          var p = cfg.profiles[i];
          var c = r.box.appendChild(el('div', 'pf-card'));
          var ico = c.appendChild(el('div', 'pf-ico'));
          ico.appendChild(makeIcon(p.icon || 'bolt'));
          var badge = c.appendChild(el('span', 'pf-badge'));
          c.appendChild(el('div', 'pf-name', p.name.toUpperCase()));
          c.appendChild(el('div', 'pf-slot', 'SLOT ' + pad(i + 1) + ' // ' + p.pages.length + ' PÁGINAS'));
          c.appendChild(el('div', 'pf-desc', p.description || ''));
          c.appendChild(el('div', 'pf-apps', p.apps.length ? 'AUTO: ' + p.apps.join(' · ') : 'SIN CAMBIO AUTOMÁTICO'));
          var btn = c.appendChild(el('div', 'pf-btn'));
          bindPress(c, function () { if (i !== profileIndex) selectProfile(i); });
          r.cards.push({ el: c, badge: badge, btn: btn });
        })(i);
      }
    },
    layout: function (t) {
      var r = t.refs;
      if (!t.pw) return;
      var f = t.base_font;
      var padd = 0.75 * f;
      var top = 2.3 * f;
      var bw = t.pw - 2 * padd;
      var bh = t.ph - top - padd;
      var n = r.cards.length;
      var cols = t.def.columns || (bw > 640 ? 2 : 1);
      if (n < cols) cols = n;
      var rows = Math.ceil(n / cols);
      var gap = f * 0.8;
      var cw = (bw - gap * (cols - 1)) / cols;
      var ch = (bh - gap * (rows - 1)) / rows;
      var fs = clamp(Math.min(ch / 9, cw / 22), 9, 15);
      r.box.style.left = padd + 'px';
      r.box.style.top = top + 'px';
      for (var i = 0; i < n; i++) {
        var s = r.cards[i].el.style;
        s.left = Math.round((i % cols) * (cw + gap)) + 'px';
        s.top = Math.round(Math.floor(i / cols) * (ch + gap)) + 'px';
        s.width = Math.round(cw) + 'px';
        s.height = Math.round(ch) + 'px';
        s.fontSize = fs + 'px';
      }
      R.profiles.update(t);
    },
    update: function (t) {
      var r = t.refs;
      var auto = 0;
      for (var i = 0; i < cfg.profiles.length; i++) if (cfg.profiles[i].apps.length) auto++;
      setText(r.right, cfg.profiles.length + ' PERFILES · AUTO-SWITCH ' + (auto ? 'ON' : 'OFF') + (state && state.frontApp ? ' · AL FRENTE: ' + state.frontApp.toUpperCase() : ''));
      for (var j = 0; j < r.cards.length; j++) {
        var c = r.cards[j];
        var act = j === profileIndex;
        setClass(c.el, 'pf-card' + (act ? ' active' : ''));
        setText(c.badge, act ? '● EN USO' : 'STANDBY');
        setText(c.btn, act ? '✓ EN USO (ACTIVO)' : '▶ ACTIVAR PERFIL');
      }
    }
  };

  R.unknown = {
    create: function (t) {
      t.el.appendChild(el('div', 'line muted', 'Widget "' + t.def.type + '" desconocido'));
    }
  };

  // ===================== arranque =====================
  function init() {
    loadIcons(start);
  }
  function start() {
    buildShell();
    bindSwipe();

    // Evita el rebote/scroll de Safari (en iOS nuevos el listener debe ser no pasivo).
    var passive = false;
    try {
      var opts = Object.defineProperty({}, 'passive', { get: function () { passive = true; return true; } });
      window.addEventListener('testpassive', null, opts);
      window.removeEventListener('testpassive', null, opts);
    } catch (e) {}
    document.addEventListener('touchmove', function (e) { if (e.cancelable) e.preventDefault(); }, passive ? { passive: false } : false);

    var rt = null;
    function onResize() {
      clearTimeout(rt);
      rt = setTimeout(function () {
        if (!cfg) return;
        var wasRail = lay.railOn;
        layout();
        if (wasRail !== lay.railOn) renderNav();
        tickAll();
      }, 120);
    }
    window.addEventListener('resize', onResize, false);
    window.addEventListener('orientationchange', onResize, false);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) pollSoon(50); }, false);
    window.addEventListener('pageshow', function () { pollSoon(50); }, false);

    setOnline(false);
    loadConfig();
    startTicker();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, false);
  else init();
})();
