/* =========================================================
   Zero-Dependency RFC 6455 WebSocket Server (Node.js 22)
   Supports fragmented frames, 7/16/64-bit lengths, ping/pong,
   clean close handshake, and safe abrupt teardown.
   ========================================================= */
'use strict';

const crypto = require('crypto');
const EventEmitter = require('events');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MiB safety cap

function encodeFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len <= 0xffff) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

class WSConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.readyState = 1; // OPEN
    this.buffer = Buffer.alloc(0);
    this.fragOpcode = 0;
    this.fragChunks = [];
    this._closedEmitted = false;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('end', () => this._finalizeClose(1000, 'eof'));
    socket.on('close', () => this._finalizeClose(1006, 'closed'));
    socket.on('error', () => this._finalizeClose(1006, 'error'));
  }

  _onData(chunk) {
    if (this.readyState >= 3) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
          this.close(1009, 'Message too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_PAYLOAD_BYTES) {
        this.close(1009, 'Message too large');
        return;
      }

      const maskLen = masked ? 4 : 0;
      const totalLen = offset + maskLen + payloadLen;
      if (this.buffer.length < totalLen) return;

      let payload = Buffer.allocUnsafe(payloadLen);
      if (masked) {
        const maskKey = this.buffer.subarray(offset, offset + 4);
        const raw = this.buffer.subarray(offset + 4, totalLen);
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = raw[i] ^ maskKey[i & 3];
        }
      } else {
        this.buffer.copy(payload, 0, offset + maskLen, totalLen);
      }

      this.buffer = this.buffer.subarray(totalLen);

      // Control frames (can appear between fragmented data frames)
      if (opcode === 0x8) {
        // Close frame
        let code = 1000;
        let reason = '';
        if (payload.length >= 2) {
          code = payload.readUInt16BE(0);
          reason = payload.subarray(2).toString('utf8');
        }
        if (this.readyState === 1) {
          this.readyState = 2;
          try {
            const echo = Buffer.alloc(2);
            echo.writeUInt16BE(code, 0);
            this.socket.write(encodeFrame(0x8, echo));
          } catch (_) {}
          try { this.socket.end(); } catch (_) {}
        }
        this._finalizeClose(code, reason);
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        if (this.readyState === 1) {
          try { this.socket.write(encodeFrame(0xA, payload)); } catch (_) {}
        }
        continue;
      }
      if (opcode === 0xA) {
        // Pong
        this.emit('pong', payload);
        continue;
      }

      // Data frames (text 0x1, binary 0x2, continuation 0x0)
      if (opcode === 0x0) {
        if (this.fragOpcode === 0) continue;
        this.fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragChunks);
          const op = this.fragOpcode;
          this.fragOpcode = 0;
          this.fragChunks = [];
          this._deliverMessage(op, full);
        }
      } else if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this._deliverMessage(opcode, payload);
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
        }
      }
    }
  }

  _deliverMessage(opcode, buf) {
    if (opcode === 0x1) {
      this.emit('message', buf.toString('utf8'), false);
    } else {
      this.emit('message', buf, true);
    }
  }

  send(data) {
    if (this.readyState !== 1 || this.socket.destroyed) return false;
    try {
      const isBuf = Buffer.isBuffer(data);
      const frame = encodeFrame(isBuf ? 0x2 : 0x1, isBuf ? data : Buffer.from(String(data), 'utf8'));
      this.socket.write(frame);
      return true;
    } catch (_) {
      this._finalizeClose(1006, 'write_error');
      return false;
    }
  }

  sendJSON(obj) {
    return this.send(JSON.stringify(obj));
  }

  close(code = 1000, reason = '') {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    try {
      const rBuf = Buffer.from(reason || '', 'utf8');
      const payload = Buffer.allocUnsafe(2 + rBuf.length);
      payload.writeUInt16BE(code, 0);
      rBuf.copy(payload, 2);
      this.socket.write(encodeFrame(0x8, payload));
    } catch (_) {}
    try { this.socket.end(); } catch (_) {}
    setTimeout(() => {
      try { this.socket.destroy(); } catch (_) {}
      this._finalizeClose(code, reason);
    }, 50).unref();
  }

  terminate() {
    this.readyState = 3;
    try { this.socket.destroy(); } catch (_) {}
    this._finalizeClose(1006, 'terminated');
  }

  _finalizeClose(code, reason) {
    this.readyState = 3;
    if (this._closedEmitted) return;
    this._closedEmitted = true;
    this.emit('close', code, reason);
  }
}

function attachWebSocketServer(httpServer, wsPath, onConnection) {
  const targetPath = wsPath || '/ws';
  const connections = new Set();

  const onUpgrade = (req, socket) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath !== targetPath) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    const upgradeHeader = (req.headers.upgrade || '').toLowerCase();
    if (!key || upgradeHeader !== 'websocket') {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n'
    ];

    try {
      socket.setNoDelay(true);
      socket.write(headers.join('\r\n'));
    } catch (_) {
      socket.destroy();
      return;
    }

    const conn = new WSConnection(socket);
    connections.add(conn);
    conn.on('close', () => connections.delete(conn));
    onConnection(conn, req);
  };

  httpServer.on('upgrade', onUpgrade);

  return {
    connections,
    closeAll() {
      httpServer.off('upgrade', onUpgrade);
      for (const conn of Array.from(connections)) {
        conn.terminate();
      }
      connections.clear();
    }
  };
}

module.exports = {
  attachWebSocketServer,
  WSConnection
};
