'use strict';
/**
 * Conexión con OBS Studio vía obs-websocket v5 (incluido en OBS 28+).
 * Mantiene en memoria el estado de escenas, salidas y audio, actualizado por eventos,
 * y expone acciones para los botones del StreamPad.
 */
const crypto = require('crypto');
const { WSClient } = require('./ws');
const { log } = require('./util');

const OP = { Hello: 0, Identify: 1, Identified: 2, Reidentify: 3, Event: 5, Request: 6, RequestResponse: 7 };
// General, Config, Scenes, Inputs, Transitions, Filters, Outputs, SceneItems, MediaInputs, Vendors, Ui
const EVENT_SUBS = 2047;
const METER_SUBS = 65536; // InputVolumeMeters (alto volumen: ~20 por segundo)
const MONITOR = {
  none: 'OBS_MONITORING_TYPE_NONE',
  monitor: 'OBS_MONITORING_TYPE_MONITOR_ONLY',
  both: 'OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT',
};

const CLOSE_REASONS = {
  4008: 'OBS pide contraseña: configura "obs.password"',
  4009: 'Contraseña de OBS incorrecta ("obs.password")',
  4010: 'Versión de obs-websocket no compatible',
};

const sha256b64 = (s) => crypto.createHash('sha256').update(s).digest('base64');

function emptyState() {
  return {
    connected: false,
    error: null,
    obsVersion: null,
    studio: false,
    program: null,
    preview: null,
    scenes: [],
    stream: { active: false, reconnecting: false, duration: 0, congestion: 0, bytes: 0, kbps: 0, skipped: 0, total: 0, at: 0 },
    record: { active: false, paused: false, duration: 0, bytes: 0, kbps: 0, at: 0 },
    virtualcam: false,
    replay: null, // null = replay buffer no configurado
    inputs: [],
    stats: null,
    canvas: { w: 1920, h: 1080 },
  };
}

function sceneNames(list) {
  return (list || [])
    .slice()
    .sort((a, b) => (b.sceneIndex || 0) - (a.sceneIndex || 0))
    .map((s) => s.sceneName);
}

class OBSConnection {
  constructor() {
    this.cfg = null;
    this.key = '';
    this.wanted = false;
    this.ws = null;
    this.state = emptyState();
    this.pending = new Map();
    this.reqId = 0;
    this.retryTimer = null;
    this.pollTimer = null;
    this.failLogged = false;
    this.items = new Map(); // escena -> Map(fuente -> { id, enabled })
    this.itemsPending = new Map();
    this.shots = new Map();
    this.meters = false;
    this.levels = new Map(); // fuente -> { ch: [peakMul…], at }
  }

  /** Conecta o desconecta según si la configuración usa OBS. */
  configure(cfg, wanted, meters) {
    this.cfg = cfg;
    this.wanted = wanted;
    const m = !!meters;
    if (m !== this.meters) {
      this.meters = m;
      if (this.state.connected) this.send(OP.Reidentify, { eventSubscriptions: this.subs() });
      if (!m) this.levels.clear();
    }
    const key = JSON.stringify([cfg.host, cfg.port, cfg.password]);
    if (!wanted) {
      this.key = '';
      this.disconnect();
      return;
    }
    if (key !== this.key) {
      this.key = key;
      this.failLogged = false;
      this.disconnect();
      this.connect();
    } else if (!this.ws) {
      this.connect();
    }
  }

  connect() {
    clearTimeout(this.retryTimer);
    if (!this.wanted) return;
    const url = `ws://${this.cfg.host || '127.0.0.1'}:${Number(this.cfg.port) || 4455}`;
    const ws = new WSClient(url, 'obswebsocket.json');
    this.ws = ws;
    ws.on('message', (txt) => {
      if (this.ws === ws) this.onMessage(txt);
    });
    ws.on('close', (err, code, reason) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.onDisconnected(CLOSE_REASONS[code] || reason || (err && err.message) || 'conexión cerrada');
    });
    ws.connect(4000);
  }

  disconnect() {
    clearTimeout(this.retryTimer);
    clearInterval(this.pollTimer);
    this.pollTimer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) ws.close();
    this.rejectAll('Desconectado de OBS');
    this.state = emptyState();
  }

  rejectAll(msg) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(msg));
    }
    this.pending.clear();
  }

  onDisconnected(reason) {
    const was = this.state.connected;
    clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.rejectAll('OBS se desconectó');
    this.items.clear();
    this.state = emptyState();
    if (/ECONNREFUSED/.test(reason)) reason = 'OBS no está abierto (o el servidor WebSocket está apagado)';
    this.state.error = reason;
    if (was) log('OBS desconectado: ' + reason);
    else if (!this.failLogged) {
      log('No se pudo conectar a OBS: ' + reason + ' — reintentando cada 5 s');
      this.failLogged = true;
    }
    if (this.wanted) this.retryTimer = setTimeout(() => this.connect(), 5000);
  }

  subs() {
    return EVENT_SUBS | (this.meters ? METER_SUBS : 0);
  }

  send(op, d) {
    if (this.ws) this.ws.send(JSON.stringify({ op, d }));
  }

  onMessage(txt) {
    let m;
    try {
      m = JSON.parse(txt);
    } catch (e) {
      return;
    }
    const d = m.d || {};
    if (m.op === OP.Hello) {
      const ident = { rpcVersion: 1, eventSubscriptions: this.subs() };
      if (d.authentication) {
        if (!this.cfg.password) {
          this.state.error = CLOSE_REASONS[4008];
        }
        const secret = sha256b64(String(this.cfg.password || '') + d.authentication.salt);
        ident.authentication = sha256b64(secret + d.authentication.challenge);
      }
      this.state.obsVersion = d.obsWebSocketVersion;
      this.send(OP.Identify, ident);
    } else if (m.op === OP.Identified) {
      this.state.connected = true;
      this.state.error = null;
      this.failLogged = false;
      log('Conectado a OBS (obs-websocket ' + (this.state.obsVersion || '?') + ')');
      this.refreshAll();
      this.pollTimer = setInterval(() => this.pollStatus(), 2000);
    } else if (m.op === OP.RequestResponse) {
      const p = this.pending.get(d.requestId);
      if (!p) return;
      this.pending.delete(d.requestId);
      clearTimeout(p.timer);
      const st = d.requestStatus || {};
      if (st.result) p.resolve(d.responseData || {});
      else {
        let text = st.comment || 'OBS respondió con error ' + st.code;
        if (st.code === 600) text = 'No se encontró en OBS — ' + text;
        const e = new Error(text);
        e.code = st.code;
        p.reject(e);
      }
    } else if (m.op === OP.Event) {
      try {
        this.onEvent(d.eventType, d.eventData || {});
      } catch (e) {
        log('Evento OBS: ' + e.message);
      }
    }
  }

  request(requestType, requestData, timeout) {
    if (!this.ws || !this.state.connected) return Promise.reject(new Error(this.offlineMessage()));
    const requestId = 'sp' + ++this.reqId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('OBS no respondió a ' + requestType));
      }, timeout || 5000);
      this.pending.set(requestId, { resolve, reject, timer });
      this.send(OP.Request, { requestType, requestId, requestData: requestData || {} });
    });
  }

  offlineMessage() {
    return 'OBS no está conectado' + (this.state.error ? ' — ' + this.state.error : '');
  }

  // ---------------- lectura de estado ----------------
  async refreshAll() {
    await Promise.all([
      this.refreshScenes(),
      this.refreshStudio(),
      this.refreshInputs(),
      this.refreshOutputs(),
      this.request('GetVideoSettings')
        .then((v) => (this.state.canvas = { w: v.baseWidth, h: v.baseHeight }))
        .catch(() => {}),
    ]).catch((e) => log('OBS: ' + e.message));
  }

  async refreshScenes() {
    const r = await this.request('GetSceneList');
    this.state.scenes = sceneNames(r.scenes);
    this.state.program = r.currentProgramSceneName || null;
    this.state.preview = this.state.studio ? r.currentPreviewSceneName || null : null;
  }

  async refreshStudio() {
    const r = await this.request('GetStudioModeEnabled');
    this.state.studio = !!r.studioModeEnabled;
    if (this.state.studio) {
      const p = await this.request('GetCurrentPreviewScene').catch(() => null);
      this.state.preview = p ? p.currentPreviewSceneName || p.sceneName : null;
    } else this.state.preview = null;
  }

  async refreshInputs() {
    const r = await this.request('GetInputList');
    const out = [];
    await Promise.all(
      (r.inputs || []).map(async (inp, i) => {
        const name = inp.inputName;
        try {
          const m = await this.request('GetInputMute', { inputName: name });
          const [v, mon, filters] = await Promise.all([
            this.request('GetInputVolume', { inputName: name }).catch(() => ({})),
            this.request('GetInputAudioMonitorType', { inputName: name }).catch(() => ({})),
            this.fetchFilters(name),
          ]);
          out.push({
            i, name, kind: inp.inputKind, muted: !!m.inputMuted,
            db: v.inputVolumeDb == null ? 0 : v.inputVolumeDb,
            monitor: mon.monitorType || MONITOR.none,
            filters,
          });
        } catch (e) {
          // fuente sin audio
        }
      })
    );
    out.sort((a, b) => a.i - b.i);
    this.state.inputs = out.map(({ name, kind, muted, db, monitor, filters }) => ({ name, kind, muted, db, monitor, filters }));
  }

  fetchFilters(source) {
    return this.request('GetSourceFilterList', { sourceName: source })
      .then((r) => (r.filters || []).map((f) => ({ name: f.filterName, enabled: !!f.filterEnabled })))
      .catch(() => []);
  }

  async refreshFilters(source) {
    const inp = this.state.inputs.find((x) => x.name === source);
    if (inp) inp.filters = await this.fetchFilters(source);
  }

  /** Niveles en vivo (dBFS) por fuente y un "master" aproximado (máximo de las fuentes no silenciadas). */
  levelSnapshot() {
    const now = Date.now();
    const out = {};
    const master = [-100, -100];
    const toDb = (mul) => (mul > 0 ? Math.max(-100, Math.round(20 * Math.log10(mul) * 10) / 10) : -100);
    for (const [name, lv] of this.levels) {
      if (now - lv.at > 1000) continue;
      const chs = lv.ch.map(toDb);
      out[name] = chs.length ? Math.max.apply(null, chs) : -100;
      const inp = this.state.inputs.find((x) => x.name === name);
      if (inp && !inp.muted) {
        master[0] = Math.max(master[0], chs[0] == null ? -100 : chs[0]);
        master[1] = Math.max(master[1], chs[1] == null ? (chs[0] == null ? -100 : chs[0]) : chs[1]);
      }
    }
    return { inputs: out, master, at: now };
  }

  async refreshOutputs() {
    const s = this.state;
    await Promise.all([
      this.pollStatus(),
      this.request('GetVirtualCamStatus').then((r) => (s.virtualcam = !!r.outputActive)).catch(() => {}),
      this.request('GetReplayBufferStatus').then((r) => (s.replay = !!r.outputActive)).catch(() => (s.replay = null)),
    ]);
  }

  async pollStatus() {
    if (!this.state.connected) return;
    const s = this.state;
    const now = Date.now();
    await Promise.all([
      this.request('GetStreamStatus')
        .then((r) => {
          const prev = s.stream;
          const kbps = r.outputActive && prev.at && r.outputBytes >= prev.bytes && now > prev.at
            ? Math.round(((r.outputBytes - prev.bytes) * 8) / (now - prev.at))
            : 0;
          s.stream = {
            kbps,
            active: !!r.outputActive,
            reconnecting: !!r.outputReconnecting,
            duration: r.outputDuration || 0,
            congestion: r.outputCongestion || 0,
            bytes: r.outputBytes || 0,
            skipped: r.outputSkippedFrames || 0,
            total: r.outputTotalFrames || 0,
            at: now,
          };
        })
        .catch(() => {}),
      this.request('GetRecordStatus')
        .then((r) => {
          const prev = s.record;
          const kbps = r.outputActive && prev.at && r.outputBytes >= prev.bytes && now > prev.at
            ? Math.round(((r.outputBytes - prev.bytes) * 8) / (now - prev.at))
            : 0;
          s.record = {
            kbps,
            active: !!r.outputActive,
            paused: !!r.outputPaused,
            duration: r.outputDuration || 0,
            bytes: r.outputBytes || 0,
            at: now,
          };
        })
        .catch(() => {}),
      this.request('GetStats')
        .then((r) => {
          s.stats = {
            cpu: Math.round((r.cpuUsage || 0) * 10) / 10,
            fps: Math.round((r.activeFps || 0) * 10) / 10,
            renderSkipped: r.renderSkippedFrames || 0,
            renderTotal: r.renderTotalFrames || 0,
            outputSkipped: r.outputSkippedFrames || 0,
            outputTotal: r.outputTotalFrames || 0,
            frameTime: Math.round((r.averageFrameRenderTime || 0) * 100) / 100,
            memory: Math.round(r.memoryUsage || 0),
            disk: Math.round(r.availableDiskSpace || 0),
          };
        })
        .catch(() => {}),
    ]);
  }

  onEvent(type, d) {
    const s = this.state;
    switch (type) {
      case 'CurrentProgramSceneChanged':
        s.program = d.sceneName;
        break;
      case 'CurrentPreviewSceneChanged':
        s.preview = d.sceneName;
        break;
      case 'SceneListChanged':
        s.scenes = sceneNames(d.scenes);
        break;
      case 'SceneCreated':
      case 'SceneRemoved':
      case 'SceneNameChanged':
        this.items.clear();
        this.refreshScenes().catch(() => {});
        break;
      case 'StudioModeStateChanged':
        s.studio = !!d.studioModeEnabled;
        if (!s.studio) s.preview = null;
        else this.refreshStudio().catch(() => {});
        break;
      case 'StreamStateChanged':
        s.stream.active = !!d.outputActive;
        s.stream.reconnecting = d.outputState === 'OBS_WEBSOCKET_OUTPUT_RECONNECTING';
        if (!d.outputActive) s.stream.duration = 0;
        s.stream.at = Date.now();
        this.pollStatus().catch(() => {});
        break;
      case 'RecordStateChanged':
        s.record.active = !!d.outputActive;
        s.record.paused = d.outputState === 'OBS_WEBSOCKET_OUTPUT_PAUSED';
        if (!d.outputActive) s.record.duration = 0;
        s.record.at = Date.now();
        if (d.outputState === 'OBS_WEBSOCKET_OUTPUT_STOPPED' && d.outputPath) log('Grabación guardada: ' + d.outputPath);
        this.pollStatus().catch(() => {});
        break;
      case 'VirtualcamStateChanged':
        s.virtualcam = !!d.outputActive;
        break;
      case 'ReplayBufferStateChanged':
        s.replay = !!d.outputActive;
        break;
      case 'ReplayBufferSaved':
        log('Replay guardado: ' + (d.savedReplayPath || ''));
        break;
      case 'InputMuteStateChanged': {
        const inp = s.inputs.find((x) => x.name === d.inputName);
        if (inp) inp.muted = !!d.inputMuted;
        break;
      }
      case 'InputVolumeChanged': {
        const inp = s.inputs.find((x) => x.name === d.inputName);
        if (inp) inp.db = d.inputVolumeDb;
        break;
      }
      case 'InputVolumeMeters': {
        const now = Date.now();
        (d.inputs || []).forEach((x) => {
          const ch = (x.inputLevelsMul || []).map((c) => (c && c[1]) || 0);
          this.levels.set(x.inputName, { ch, at: now });
        });
        break;
      }
      case 'InputAudioMonitorTypeChanged': {
        const inp = s.inputs.find((x) => x.name === d.inputName);
        if (inp) inp.monitor = d.monitorType;
        break;
      }
      case 'SourceFilterEnableStateChanged': {
        const inp = s.inputs.find((x) => x.name === d.sourceName);
        const f = inp && inp.filters && inp.filters.find((x) => x.name === d.filterName);
        if (f) f.enabled = !!d.filterEnabled;
        break;
      }
      case 'SourceFilterCreated':
      case 'SourceFilterRemoved':
      case 'SourceFilterNameChanged':
      case 'SourceFilterListReindexed':
        this.refreshFilters(d.sourceName).catch(() => {});
        break;
      case 'InputCreated':
      case 'InputRemoved':
      case 'InputNameChanged':
        this.items.clear();
        this.refreshInputs().catch(() => {});
        break;
      case 'SceneItemEnableStateChanged': {
        const m = this.items.get(d.sceneName);
        if (m) for (const v of m.values()) if (v.id === d.sceneItemId) v.enabled = !!d.sceneItemEnabled;
        break;
      }
      case 'SceneItemCreated':
      case 'SceneItemRemoved':
      case 'SceneItemListReindexed':
        this.items.delete(d.sceneName);
        break;
      default:
        break;
    }
  }

  /** Fuentes de una escena (cacheadas). Si no están en caché, las pide y devuelve null. */
  sceneItems(scene, wait) {
    if (!scene) return wait ? Promise.resolve(null) : null;
    if (this.items.has(scene)) return wait ? Promise.resolve(this.items.get(scene)) : this.items.get(scene);
    if (!this.itemsPending.has(scene) && this.state.connected) {
      const p = this.request('GetSceneItemList', { sceneName: scene })
        .then((r) => {
          const m = new Map();
          (r.sceneItems || []).forEach((it) => m.set(it.sourceName, { id: it.sceneItemId, enabled: !!it.sceneItemEnabled }));
          this.items.set(scene, m);
          return m;
        })
        .catch(() => null)
        .finally(() => this.itemsPending.delete(scene));
      this.itemsPending.set(scene, p);
    }
    return wait ? this.itemsPending.get(scene) || Promise.resolve(null) : null;
  }

  /** Captura JPG de una escena o fuente, con caché corta para no saturar OBS. */
  screenshot(source, width) {
    width = Math.max(64, Math.min(1280, Math.round(Number(width) || 320)));
    const key = source + '@' + width;
    const c = this.shots.get(key);
    if (c && (c.pending || Date.now() - c.at < 800)) return c.pending || Promise.resolve(c.buf);
    const pending = this.request('GetSourceScreenshot', {
      sourceName: source,
      imageFormat: 'jpg',
      imageWidth: width,
      imageCompressionQuality: 65,
    }).then(
      (r) => {
        const b64 = String(r.imageData || '').replace(/^data:image\/\w+;base64,/, '');
        const buf = Buffer.from(b64, 'base64');
        this.shots.set(key, { buf, at: Date.now() });
        if (this.shots.size > 60) this.shots.delete(this.shots.keys().next().value);
        return buf;
      },
      (e) => {
        this.shots.delete(key);
        throw e;
      }
    );
    this.shots.set(key, { pending, at: Date.now() });
    return pending;
  }

  // ---------------- acciones ----------------
  async execute(a) {
    const s = this.state;
    if (!s.connected) throw new Error(this.offlineMessage());
    const mode = a.mode || 'toggle';
    const pick = (t, start, stop) => (mode === 'start' ? start : mode === 'stop' ? stop : t);

    switch (a.command) {
      case 'scene': {
        if (!a.scene) throw new Error('Falta "scene"');
        const toPreview =
          s.studio && (a.preview === true || (a.preview !== false && (this.cfg.studioModeTarget || 'preview') === 'preview'));
        await this.request(toPreview ? 'SetCurrentPreviewScene' : 'SetCurrentProgramScene', { sceneName: a.scene });
        if (toPreview) s.preview = a.scene;
        else s.program = a.scene;
        return (toPreview ? 'Vista previa: ' : 'Escena: ') + a.scene;
      }
      case 'transition':
        if (!s.studio) throw new Error('Studio Mode no está activo en OBS');
        await this.request('TriggerStudioModeTransition');
        return 'Transición';
      case 'studiomode': {
        const next = mode === 'start' ? true : mode === 'stop' ? false : !s.studio;
        await this.request('SetStudioModeEnabled', { studioModeEnabled: next });
        return next ? 'Studio Mode activado' : 'Studio Mode desactivado';
      }
      case 'stream':
        await this.request(pick('ToggleStream', 'StartStream', 'StopStream'));
        return 'Transmisión';
      case 'record':
        await this.request(pick('ToggleRecord', 'StartRecord', 'StopRecord'));
        return 'Grabación';
      case 'recordpause':
        if (!s.record.active) throw new Error('No hay una grabación en curso');
        await this.request(pick('ToggleRecordPause', 'PauseRecord', 'ResumeRecord'));
        return 'Pausa de grabación';
      case 'virtualcam':
        await this.request(pick('ToggleVirtualCam', 'StartVirtualCam', 'StopVirtualCam'));
        return 'Cámara virtual';
      case 'replaybuffer':
        await this.request(pick('ToggleReplayBuffer', 'StartReplayBuffer', 'StopReplayBuffer'));
        return 'Replay buffer';
      case 'replay':
        if (!s.replay) throw new Error('El Replay Buffer está apagado (actívalo en OBS o con "replaybuffer")');
        await this.request('SaveReplayBuffer');
        return 'Replay guardado';
      case 'mute': {
        if (!a.input) throw new Error('Falta "input"');
        if (a.mute === undefined || a.mute === 'toggle') {
          const r = await this.request('ToggleInputMute', { inputName: a.input });
          return r.inputMuted ? a.input + ' silenciado' : a.input + ' activo';
        }
        await this.request('SetInputMute', { inputName: a.input, inputMuted: !!a.mute });
        return a.mute ? a.input + ' silenciado' : a.input + ' activo';
      }
      case 'muteall': {
        const mute = a.mute === undefined ? true : !!a.mute;
        const list = s.inputs.filter((x) => !a.except || a.except.indexOf(x.name) === -1);
        await Promise.all(list.map((x) => this.request('SetInputMute', { inputName: x.name, inputMuted: mute }).catch(() => {})));
        return mute ? 'Todo el audio silenciado' : 'Audio activado';
      }
      case 'panic': {
        await Promise.all(s.inputs.map((x) => this.request('SetInputMute', { inputName: x.name, inputMuted: true }).catch(() => {})));
        const scene = a.scene || this.cfg.panicScene;
        if (scene && s.scenes.indexOf(scene) !== -1) await this.request('SetCurrentProgramScene', { sceneName: scene });
        return 'PANIC: audio silenciado' + (scene ? ' · escena ' + scene : '');
      }
      case 'monitor': {
        if (!a.input) throw new Error('Falta "input"');
        const inp = s.inputs.find((x) => x.name === a.input);
        let next = MONITOR[a.monitor];
        if (!next) next = inp && inp.monitor && inp.monitor !== MONITOR.none ? MONITOR.none : MONITOR.both;
        await this.request('SetInputAudioMonitorType', { inputName: a.input, monitorType: next });
        if (inp) inp.monitor = next;
        return next === MONITOR.none ? 'Monitoreo apagado' : 'Monitoreo activado';
      }
      case 'volume': {
        if (!a.input) throw new Error('Falta "input"');
        let db;
        if (a.set !== undefined) db = Number(a.set);
        else {
          const cur = await this.request('GetInputVolume', { inputName: a.input });
          let base = cur.inputVolumeDb;
          if (base == null || base < -60) base = -30;
          db = base + (Number(a.change) || 0);
        }
        db = Math.max(-100, Math.min(26, Math.round(db * 10) / 10));
        await this.request('SetInputVolume', { inputName: a.input, inputVolumeDb: db });
        return a.input + ' ' + db + ' dB';
      }
      case 'source': {
        if (!a.source) throw new Error('Falta "source"');
        const scene = a.scene || s.program;
        const r = await this.request('GetSceneItemId', { sceneName: scene, sourceName: a.source });
        const cur = await this.request('GetSceneItemEnabled', { sceneName: scene, sceneItemId: r.sceneItemId });
        const next = a.visible === undefined || a.visible === 'toggle' ? !cur.sceneItemEnabled : !!a.visible;
        await this.request('SetSceneItemEnabled', { sceneName: scene, sceneItemId: r.sceneItemId, sceneItemEnabled: next });
        const m = this.items.get(scene);
        if (m && m.get(a.source)) m.get(a.source).enabled = next;
        return a.source + (next ? ' visible' : ' oculto');
      }
      case 'filter': {
        if (!a.source || !a.filter) throw new Error('Faltan "source" y "filter"');
        const f = await this.request('GetSourceFilter', { sourceName: a.source, filterName: a.filter });
        const next = a.enabled === undefined || a.enabled === 'toggle' ? !f.filterEnabled : !!a.enabled;
        await this.request('SetSourceFilterEnabled', { sourceName: a.source, filterName: a.filter, filterEnabled: next });
        return a.filter + (next ? ' activado' : ' desactivado');
      }
      case 'hotkey':
        if (!a.hotkey) throw new Error('Falta "hotkey"');
        await this.request('TriggerHotkeyByName', { hotkeyName: a.hotkey });
        return 'Atajo enviado';
      case 'request': {
        if (!a.requestType) throw new Error('Falta "requestType"');
        const r = await this.request(a.requestType, a.requestData || {});
        return JSON.stringify(r).slice(0, 300) || 'Listo';
      }
      default:
        throw new Error('Comando de OBS desconocido: ' + a.command);
    }
  }

  /** Estado visual de un botón con acción de OBS (para resaltarlo en el iPad). */
  buttonState(a) {
    const s = this.state;
    if (!s.connected) return 'offline';
    switch (a.command) {
      case 'scene':
        return s.program === a.scene ? 'program' : s.preview === a.scene ? 'preview' : '';
      case 'stream':
        return s.stream.active ? (s.stream.reconnecting ? 'warn' : 'live') : '';
      case 'record':
        return s.record.active ? (s.record.paused ? 'paused' : 'rec') : '';
      case 'recordpause':
        return s.record.paused ? 'paused' : '';
      case 'virtualcam':
        return s.virtualcam ? 'on' : '';
      case 'replaybuffer':
      case 'replay':
        return s.replay ? 'on' : s.replay === null && a.command === 'replay' ? 'disabled' : '';
      case 'studiomode':
        return s.studio ? 'on' : '';
      case 'transition':
        return s.studio ? '' : 'disabled';
      case 'mute': {
        const inp = s.inputs.find((x) => x.name === a.input);
        return inp ? (inp.muted ? 'muted' : '') : 'disabled';
      }
      case 'muteall':
        return s.inputs.length && s.inputs.every((x) => x.muted) ? 'muted' : '';
      case 'monitor': {
        const inp = s.inputs.find((x) => x.name === a.input);
        return inp ? (inp.monitor && inp.monitor !== MONITOR.none ? 'on' : '') : 'disabled';
      }
      case 'filter': {
        const inp = s.inputs.find((x) => x.name === a.source);
        const f = inp && inp.filters && inp.filters.find((x) => x.name === a.filter);
        return f ? (f.enabled ? 'on' : '') : '';
      }
      case 'source': {
        const m = this.sceneItems(a.scene || s.program);
        const it = m && m.get(a.source);
        return it ? (it.enabled ? 'on' : '') : '';
      }
      default:
        return '';
    }
  }

  publicState() {
    const s = this.state;
    return {
      connected: s.connected,
      error: s.error,
      studio: s.studio,
      program: s.program,
      preview: s.preview,
      scenes: s.scenes,
      stream: s.stream,
      record: s.record,
      virtualcam: s.virtualcam,
      replay: s.replay,
      inputs: s.inputs,
      stats: s.stats,
      canvas: s.canvas,
    };
  }
}

module.exports = new OBSConnection();
