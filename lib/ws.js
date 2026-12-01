'use strict';
/**
 * Cliente WebSocket mínimo (RFC 6455) sin dependencias, suficiente para obs-websocket.
 * Así StreamPad funciona con cualquier versión de Node ≥ 16, tenga o no WebSocket global.
 */
const http = require('http');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class WSClient extends EventEmitter {
  constructor(url, protocol) {
    super();
    this.url = new URL(url);
    this.protocol = protocol;
    this.socket = null;
    this.open = false;
    this.buf = Buffer.alloc(0);
    this.frags = [];
    this.closed = false;
  }

  connect(timeoutMs) {
    const key = crypto.randomBytes(16).toString('base64');
    const headers = {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Key': key,
      'Sec-WebSocket-Version': '13',
    };
    if (this.protocol) headers['Sec-WebSocket-Protocol'] = this.protocol;
    const req = http.request({
      host: this.url.hostname,
      port: this.url.port || 80,
      path: (this.url.pathname || '/') + (this.url.search || ''),
      headers,
      timeout: timeoutMs || 5000,
    });
    req.on('upgrade', (res, socket, head) => {
      const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
      if (res.headers['sec-websocket-accept'] !== accept) {
        socket.destroy();
        return this._fail(new Error('respuesta WebSocket inválida'));
      }
      req.setTimeout(0);
      this.socket = socket;
      this.open = true;
      socket.setNoDelay(true);
      socket.setTimeout(0);
      socket.on('data', (d) => this._onData(d));
      socket.on('close', () => this._fail());
      socket.on('error', (e) => this._fail(e));
      this.emit('open');
      if (head && head.length) this._onData(head);
    });
    req.on('response', (res) => {
      res.resume();
      this._fail(new Error('HTTP ' + res.statusCode + ' (¿es el puerto de obs-websocket?)'));
    });
    req.on('timeout', () => req.destroy(new Error('tiempo de espera agotado')));
    req.on('error', (e) => this._fail(e));
    req.end();
  }

  _fail(err) {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    if (this.socket) this.socket.destroy();
    this.emit('close', err || null, this.closeCode, this.closeReason);
  }

  _onData(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const op = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (b.length < 10) return;
        len = Number(b.readBigUInt64BE(2));
        off = 10;
      }
      let mask = null;
      if (masked) {
        if (b.length < off + 4) return;
        mask = b.slice(off, off + 4);
        off += 4;
      }
      if (b.length < off + len) return;
      let payload = b.slice(off, off + len);
      if (mask) {
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      this.buf = b.slice(off + len);
      this._frame(fin, op, payload);
    }
  }

  _frame(fin, op, p) {
    if (op === 0x8) {
      this.closeCode = p.length >= 2 ? p.readUInt16BE(0) : null;
      this.closeReason = p.length > 2 ? p.slice(2).toString('utf8') : '';
      this._send(0x8, p.slice(0, 2));
      if (this.socket) this.socket.end();
      this._fail();
      return;
    }
    if (op === 0x9) return void this._send(0xa, p);
    if (op === 0xa) return;
    if (op === 0x1 || op === 0x2) this.frags = [p];
    else if (op === 0x0) this.frags.push(p);
    else return;
    if (fin) {
      const msg = Buffer.concat(this.frags).toString('utf8');
      this.frags = [];
      this.emit('message', msg);
    }
  }

  _send(op, payload) {
    if (!this.socket || !this.open) return false;
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    header[0] = 0x80 | op;
    const mask = crypto.randomBytes(4);
    const body = Buffer.alloc(len);
    for (let i = 0; i < len; i++) body[i] = payload[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, mask, body]));
    return true;
  }

  send(text) {
    return this._send(0x1, Buffer.from(text, 'utf8'));
  }

  close() {
    if (this.open) {
      try {
        const p = Buffer.alloc(2);
        p.writeUInt16BE(1000, 0);
        this._send(0x8, p);
      } catch (e) {}
    }
    this._fail();
  }
}

module.exports = { WSClient };
