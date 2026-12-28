/* =========================================================
   Carrom King Online — Authoritative HTTP & Multiplayer Server
   Zero external dependencies (Node.js 22 built-ins only).
   ========================================================= */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Engine = require('../shared/engine.js');
const { attachWebSocketServer } = require('./ws.js');

const PUBLIC_DIR = path.resolve(__dirname, '../public');
const SHARED_ENGINE_PATH = path.resolve(__dirname, '../shared/engine.js');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

function createInitialLeaderboard() {
  return [
    { rank: 1, name: 'Vikram_Mumbai', avatar: 0, lvl: 42, trophies: 2840, wins: 318, winRate: 79, arena: 'Mumbai Club' },
    { rank: 2, name: 'Priya_Striker', avatar: 2, lvl: 39, trophies: 2690, wins: 284, winRate: 76, arena: 'Jaipur Palace' },
    { rank: 3, name: 'Arjun_Queen', avatar: 1, lvl: 36, trophies: 2510, wins: 249, winRate: 73, arena: 'Delhi Royal' },
    { rank: 4, name: 'Neha_Precision', avatar: 4, lvl: 33, trophies: 2380, wins: 215, winRate: 71, arena: 'London Parlour' },
    { rank: 5, name: 'Kabir_Gold', avatar: 3, lvl: 30, trophies: 2215, wins: 192, winRate: 68, arena: 'Dubai Lounge' },
    { rank: 6, name: 'Sanya_Carrom', avatar: 2, lvl: 28, trophies: 2060, wins: 164, winRate: 66, arena: 'Mumbai Club' },
    { rank: 7, name: 'Dev_Breakshot', avatar: 5, lvl: 24, trophies: 1890, wins: 138, winRate: 63, arena: 'Jaipur Palace' },
    { rank: 8, name: 'Riya_Crown', avatar: 0, lvl: 21, trophies: 1740, wins: 112, winRate: 60, arena: 'Delhi Royal' }
  ];
}

function makeRoomCode(existing) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = 'CK';
    const bytes = crypto.randomBytes(4);
    for (let i = 0; i < 4; i++) code += chars[bytes[i] % chars.length];
    if (!existing.has(code)) return code;
  }
  return 'CK' + Date.now().toString(36).slice(-4).toUpperCase();
}

function sanitizeProfile(msg, fallbackId) {
  const name = String((msg && msg.name) || 'Player').replace(/[^\w\s.-]/g, '').trim().slice(0, 20) || 'Player';
  const avatar = Number.isInteger(msg && msg.avatar) ? Math.max(0, Math.min(7, msg.avatar)) : 0;
  const lvl = Number.isInteger(msg && msg.lvl) ? Math.max(1, Math.min(999, msg.lvl)) : 1;
  const strikerSkin = Engine.getStrikerSkin(msg && msg.strikerSkin).id;
  return { id: fallbackId, name, avatar, lvl, strikerSkin };
}

function sendJSON(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.sendJSON(payload);
  }
}

function createCarromServer(options) {
  const opts = options || {};
  const quiet = !!opts.quiet;
  const reconnectGraceMs = typeof opts.reconnectGraceMs === 'number' ? opts.reconnectGraceMs : 30000;
  const startedAt = Date.now();
  const leaderboard = createInitialLeaderboard();

  const clients = new Map(); // ws -> clientState
  const rooms = new Map();   // code -> room
  const queue = [];          // array of { ws, ruleMode, arenaId, joinedAt }

  function log() {
    if (!quiet) console.log.apply(console, arguments);
  }

  function recordMatchResult(winnerProfile, loserProfile, arenaId) {
    if (!winnerProfile) return;
    const arenaName = Engine.getArena(arenaId).name;
    let entry = leaderboard.find((e) => e.name === winnerProfile.name);
    if (entry) {
      entry.trophies += 30;
      entry.wins += 1;
      entry.winRate = Math.min(95, entry.winRate + 1);
      entry.arena = arenaName;
    } else {
      entry = {
        rank: leaderboard.length + 1,
        name: winnerProfile.name,
        avatar: winnerProfile.avatar || 0,
        lvl: winnerProfile.lvl || 1,
        trophies: 1650,
        wins: 1,
        winRate: 100,
        arena: arenaName
      };
      leaderboard.push(entry);
    }
    if (loserProfile) {
      const lEntry = leaderboard.find((e) => e.name === loserProfile.name);
      if (lEntry) lEntry.trophies = Math.max(1000, lEntry.trophies - 12);
    }
    leaderboard.sort((a, b) => b.trophies - a.trophies);
    leaderboard.forEach((e, idx) => { e.rank = idx + 1; });
    if (leaderboard.length > 20) leaderboard.length = 20;
  }

  function clearRoomTimers(room) {
    if (room.simTimer) {
      clearInterval(room.simTimer);
      room.simTimer = null;
    }
    for (let s = 0; s < 2; s++) {
      if (room.disconnectTimers[s]) {
        clearTimeout(room.disconnectTimers[s]);
        room.disconnectTimers[s] = null;
      }
    }
  }

  function roomBroadcast(room, payload, excludeWs) {
    for (let s = 0; s < 2; s++) {
      const sock = room.sockets[s];
      if (sock && sock !== excludeWs) sendJSON(sock, payload);
    }
    for (const sp of room.spectators) {
      if (sp && sp !== excludeWs) sendJSON(sp, payload);
    }
  }

  function removeFromQueue(ws) {
    const idx = queue.findIndex((q) => q.ws === ws);
    if (idx !== -1) queue.splice(idx, 1);
  }

  function leaveCurrentRoom(ws, forReconnect) {
    const st = clients.get(ws);
    if (!st || !st.roomCode) return;
    const room = rooms.get(st.roomCode);
    const prevSeat = st.seat;
    const prevRole = st.role;
    st.roomCode = null;
    st.seat = -1;
    st.role = null;
    if (!room) return;

    if (prevRole === 'spectator') {
      room.spectators.delete(ws);
      roomBroadcast(room, { type: 'SPECTATOR_COUNT', watchCount: room.spectators.size });
      return;
    }

    if (prevSeat !== 0 && prevSeat !== 1) return;
    if (room.sockets[prevSeat] !== ws) return;

    if (forReconnect && room.match && room.match.phase !== 'gameover') {
      room.sockets[prevSeat] = null;
      room.disconnected[prevSeat] = true;
      roomBroadcast(room, {
        type: 'OPPONENT_DISCONNECTED',
        seat: prevSeat,
        graceMs: reconnectGraceMs
      });
      if (room.disconnectTimers[prevSeat]) clearTimeout(room.disconnectTimers[prevSeat]);
      room.disconnectTimers[prevSeat] = setTimeout(() => {
        room.disconnectTimers[prevSeat] = null;
        if (!room.disconnected[prevSeat] || !room.match || room.match.phase === 'gameover') return;
        const winSeat = 1 - prevSeat;
        clearRoomTimers(room);
        room.match.phase = 'gameover';
        room.match.winner = winSeat;
        const snap = room.match.getFullSnapshot();
        recordMatchResult(room.players[winSeat], room.players[prevSeat], room.arenaId);
        roomBroadcast(room, { type: 'TURN_STATE', summary: { outcome: 'forfeit', winner: winSeat, phase: 'gameover' }, snapshot: snap });
        roomBroadcast(room, { type: 'MATCH_OVER', winner: winSeat, reason: 'disconnect', snapshot: snap });
      }, reconnectGraceMs);
      room.disconnectTimers[prevSeat].unref();
    } else {
      room.sockets[prevSeat] = null;
      if (!room.sockets[0] && !room.sockets[1] && room.spectators.size === 0) {
        clearRoomTimers(room);
        rooms.delete(room.code);
      } else if (room.match && room.match.phase !== 'gameover') {
        const winSeat = 1 - prevSeat;
        clearRoomTimers(room);
        room.match.phase = 'gameover';
        room.match.winner = winSeat;
        const snap = room.match.getFullSnapshot();
        recordMatchResult(room.players[winSeat], room.players[prevSeat], room.arenaId);
        roomBroadcast(room, { type: 'MATCH_OVER', winner: winSeat, reason: 'forfeit', snapshot: snap });
      }
    }
  }

  function startMatchInRoom(room) {
    clearRoomTimers(room);
    const x2Pocket = Math.floor(Math.random() * 4);
    room.match = new Engine.CarromMatch({
      ruleMode: room.ruleMode,
      arenaId: room.arenaId,
      x2Pocket
    });
    room.rematchReady = [false, false];
    const snapshot = room.match.getFullSnapshot();

    for (let s = 0; s < 2; s++) {
      const sock = room.sockets[s];
      if (!sock) continue;
      sendJSON(sock, {
        type: 'MATCH_START',
        code: room.code,
        role: 'player',
        seat: s,
        reconnectToken: room.tokens[s],
        ruleMode: room.ruleMode,
        arenaId: room.arenaId,
        players: room.players,
        snapshot,
        watchCount: room.spectators.size
      });
    }
    for (const sp of room.spectators) {
      sendJSON(sp, {
        type: 'MATCH_START',
        code: room.code,
        role: 'spectator',
        seat: -1,
        ruleMode: room.ruleMode,
        arenaId: room.arenaId,
        players: room.players,
        snapshot,
        watchCount: room.spectators.size
      });
    }
  }

  function createRoom(ruleMode, arenaId, hostWs, hostProfile) {
    const code = makeRoomCode(rooms);
    const token0 = crypto.randomBytes(16).toString('hex');
    const validRule = (ruleMode === 'freestyle' || ruleMode === 'disc') ? ruleMode : 'classic';
    const validArena = Engine.getArena(arenaId).id;
    const room = {
      code,
      ruleMode: validRule,
      arenaId: validArena,
      sockets: [hostWs, null],
      players: [hostProfile, null],
      tokens: [token0, null],
      disconnected: [false, false],
      disconnectTimers: [null, null],
      spectators: new Set(),
      match: null,
      simTimer: null,
      rematchReady: [false, false],
      createdAt: Date.now()
    };
    rooms.set(code, room);
    const st = clients.get(hostWs);
    st.roomCode = code;
    st.seat = 0;
    st.role = 'player';
    return room;
  }

  function runAuthoritativeSimulation(room) {
    if (room.simTimer) clearInterval(room.simTimer);
    room.simTimer = setInterval(() => {
      if (!room.match || room.match.phase !== 'simulating') {
        clearInterval(room.simTimer);
        room.simTimer = null;
        return;
      }

      const res = room.match.step(Engine.FIXED_DT);
      roomBroadcast(room, {
        type: 'PHYSICS_FRAME',
        frame: room.match.getCompactFrame(),
        hits: res.hits,
        pockets: res.pockets
      });

      if (res.settled) {
        clearInterval(room.simTimer);
        room.simTimer = null;
        const snapshot = room.match.getFullSnapshot();
        roomBroadcast(room, {
          type: 'TURN_STATE',
          summary: res.summary,
          snapshot
        });
        if (snapshot.phase === 'gameover') {
          const w = snapshot.winner;
          if (w === 0 || w === 1) {
            recordMatchResult(room.players[w], room.players[1 - w], room.arenaId);
          }
          roomBroadcast(room, {
            type: 'MATCH_OVER',
            winner: snapshot.winner,
            reason: 'completed',
            snapshot
          });
        }
      }
    }, 16);
  }

  function handleMessage(ws, raw) {
    const st = clients.get(ws);
    if (!st) return;

    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (_) {
      sendJSON(ws, { type: 'ERROR', code: 'BAD_JSON', message: 'Invalid JSON payload' });
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'HELLO': {
        st.profile = sanitizeProfile(msg, st.id);
        sendJSON(ws, {
          type: 'WELCOME',
          clientId: st.id,
          profile: st.profile,
          onlinePlayers: clients.size
        });
        break;
      }

      case 'PING': {
        sendJSON(ws, { type: 'PONG', t: msg.t, serverTime: Date.now() });
        break;
      }

      case 'ROOM_CREATE': {
        removeFromQueue(ws);
        leaveCurrentRoom(ws, false);
        const room = createRoom(msg.ruleMode, msg.arenaId, ws, st.profile);
        sendJSON(ws, {
          type: 'ROOM_CREATED',
          code: room.code,
          seat: 0,
          reconnectToken: room.tokens[0],
          ruleMode: room.ruleMode,
          arenaId: room.arenaId
        });
        break;
      }

      case 'ROOM_JOIN': {
        removeFromQueue(ws);
        const code = String(msg.code || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          sendJSON(ws, { type: 'ERROR', code: 'ROOM_NOT_FOUND', message: `Room ${code} not found` });
          return;
        }
        leaveCurrentRoom(ws, false);

        if (!room.match && !room.sockets[1]) {
          // Join as Guest (seat 1) and immediately start match
          room.sockets[1] = ws;
          room.players[1] = st.profile;
          room.tokens[1] = crypto.randomBytes(16).toString('hex');
          st.roomCode = code;
          st.seat = 1;
          st.role = 'player';
          startMatchInRoom(room);
        } else {
          // Join as Spectator
          room.spectators.add(ws);
          st.roomCode = code;
          st.seat = -1;
          st.role = 'spectator';
          sendJSON(ws, {
            type: 'MATCH_START',
            code: room.code,
            role: 'spectator',
            seat: -1,
            ruleMode: room.ruleMode,
            arenaId: room.arenaId,
            players: room.players,
            snapshot: room.match ? room.match.getFullSnapshot() : null,
            watchCount: room.spectators.size
          });
          roomBroadcast(room, { type: 'SPECTATOR_COUNT', watchCount: room.spectators.size });
        }
        break;
      }

      case 'QUEUE_JOIN': {
        leaveCurrentRoom(ws, false);
        removeFromQueue(ws);
        const ruleMode = (msg.ruleMode === 'freestyle' || msg.ruleMode === 'disc') ? msg.ruleMode : 'classic';
        const arenaId = Engine.getArena(msg.arenaId).id;

        // Pair with another waiting player matching ruleMode & arenaId
        const matchIdx = queue.findIndex(
          (q) => q.ws !== ws && q.ws.readyState === 1 && q.ruleMode === ruleMode && q.arenaId === arenaId
        );
        if (matchIdx !== -1) {
          const partner = queue.splice(matchIdx, 1)[0];
          const pState = clients.get(partner.ws);
          const room = createRoom(ruleMode, arenaId, partner.ws, pState.profile);
          room.sockets[1] = ws;
          room.players[1] = st.profile;
          room.tokens[1] = crypto.randomBytes(16).toString('hex');
          st.roomCode = room.code;
          st.seat = 1;
          st.role = 'player';
          startMatchInRoom(room);
        } else {
          queue.push({ ws, ruleMode, arenaId, joinedAt: Date.now() });
          sendJSON(ws, { type: 'QUEUE_STATUS', state: 'searching', ruleMode, arenaId, queueSize: queue.length });
        }
        break;
      }

      case 'QUEUE_LEAVE': {
        removeFromQueue(ws);
        sendJSON(ws, { type: 'QUEUE_STATUS', state: 'idle' });
        break;
      }

      case 'SLIDE': {
        const room = st.roomCode ? rooms.get(st.roomCode) : null;
        if (!room || !room.match || st.role !== 'player') return;
        const res = room.match.setStrikerX(st.seat, Number(msg.x));
        if (res.ok) {
          roomBroadcast(room, { type: 'SLIDE', seat: st.seat, x: res.x }, ws);
        }
        break;
      }

      case 'AIM': {
        const room = st.roomCode ? rooms.get(st.roomCode) : null;
        if (!room || !room.match || st.role !== 'player' || room.match.turn !== st.seat) return;
        roomBroadcast(room, {
          type: 'AIM',
          seat: st.seat,
          dx: Number(msg.dx) || 0,
          dz: Number(msg.dz) || 0,
          power: Math.max(0, Math.min(1, Number(msg.power) || 0)),
          aiming: !!msg.aiming
        }, ws);
        break;
      }

      case 'CHAT': {
        const room = st.roomCode ? rooms.get(st.roomCode) : null;
        if (!room) return;
        const text = String(msg.text || '').trim().slice(0, 140);
        if (!text) return;
        roomBroadcast(room, {
          type: 'CHAT',
          seat: st.seat,
          name: st.profile.name,
          text,
          ts: Date.now()
        });
        break;
      }

      case 'EMOJI': {
        const room = st.roomCode ? rooms.get(st.roomCode) : null;
        if (!room) return;
        const emoji = String(msg.emoji || '').trim().slice(0, 12);
        if (!emoji) return;
        roomBroadcast(room, {
          type: 'EMOJI',
          seat: st.seat,
          name: st.profile.name,
          emoji,
          ts: Date.now()
        });
        break;
      }

      case 'STRIKE': {
        const room = st.roomCode ? rooms.get(st.roomCode) : null;
        if (!room || !room.match || st.role !== 'player') {
          sendJSON(ws, { type: 'ERROR', code: 'INVALID_STRIKE', message: 'Not in an active match' });
          return;
        }
        const sx = typeof msg.sx === 'number' ? msg.sx : undefined;
        const res = room.match.strike(st.seat, Number(msg.dx), Number(msg.dz), Number(msg.power), sx);
        if (!res.ok) {
          sendJSON(ws, { type: 'ERROR', code: 'INVALID_STRIKE', message: res.error });
          return;
        }
        roomBroadcast(room, {
          type: 'STRIKE_STARTED',
          seat: st.seat,
          sx: room.match.striker.x,
          dx: Number(msg.dx),
          dz: Number(msg.dz),
          power: Number(msg.power),
          shotCount: room.match.shotCount
        });
        runAuthoritativeSimulation(room);
        break;
      }

      case 'RECONNECT': {
        const code = String(msg.code || '').trim().toUpperCase();
        const token = String(msg.reconnectToken || '');
        const room = rooms.get(code);
        if (!room) {
          sendJSON(ws, { type: 'ERROR', code: 'RECONNECT_FAILED', message: 'Room no longer exists' });
          return;
        }
        const seat = room.tokens[0] === token ? 0 : (room.tokens[1] === token ? 1 : -1);
        if (seat === -1) {
          sendJSON(ws, { type: 'ERROR', code: 'RECONNECT_FAILED', message: 'Invalid reconnect token' });
          return;
        }
        if (room.disconnectTimers[seat]) {
          clearTimeout(room.disconnectTimers[seat]);
          room.disconnectTimers[seat] = null;
        }
        room.disconnected[seat] = false;
        room.sockets[seat] = ws;
        st.roomCode = code;
        st.seat = seat;
        st.role = 'player';
        if (room.players[seat]) st.profile = room.players[seat];

        sendJSON(ws, {
          type: 'MATCH_RESTORED',
          seat,
          code: room.code,
          ruleMode: room.ruleMode,
          arenaId: room.arenaId,
          players: room.players,
          snapshot: room.match ? room.match.getFullSnapshot() : null,
          watchCount: room.spectators.size
        });
        roomBroadcast(room, { type: 'OPPONENT_RECONNECTED', seat }, ws);
        break;
      }

      case 'REMATCH': {
        const room = st.roomCode ? rooms.get(st.roomCode) : null;
        if (!room || st.role !== 'player' || !room.match || room.match.phase !== 'gameover') return;
        room.rematchReady[st.seat] = true;
        if (room.rematchReady[0] && room.rematchReady[1]) {
          startMatchInRoom(room);
        } else {
          roomBroadcast(room, { type: 'REMATCH_STATUS', ready: room.rematchReady });
        }
        break;
      }

      case 'FORFEIT': {
        const room = st.roomCode ? rooms.get(st.roomCode) : null;
        if (!room || st.role !== 'player' || !room.match || room.match.phase === 'gameover') return;
        clearRoomTimers(room);
        const winSeat = 1 - st.seat;
        room.match.phase = 'gameover';
        room.match.winner = winSeat;
        const snap = room.match.getFullSnapshot();
        recordMatchResult(room.players[winSeat], room.players[st.seat], room.arenaId);
        roomBroadcast(room, { type: 'MATCH_OVER', winner: winSeat, reason: 'forfeit', snapshot: snap });
        break;
      }

      case 'ROOM_LEAVE': {
        removeFromQueue(ws);
        leaveCurrentRoom(ws, false);
        break;
      }

      default:
        break;
    }
  }

  function serveStatic(reqPath, res) {
    if (reqPath === '/shared/engine.js') {
      fs.readFile(SHARED_ENGINE_PATH, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(data);
      });
      return;
    }

    const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const safePath = path.resolve(PUBLIC_DIR, rel);
    if (!safePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(safePath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      res.end(data);
    });
  }

  const httpServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const reqPath = decodeURIComponent(reqUrl.pathname);

    if (reqPath === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        activeRooms: rooms.size,
        onlinePlayers: clients.size,
        queueSize: queue.length
      }));
      return;
    }

    if (reqPath === '/api/leaderboard') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, leaderboard }));
      return;
    }

    if (reqPath === '/download/carrom-king.apk') {
      const apkPath = path.resolve(__dirname, '../dist/carrom-king-v1.0.apk');
      fs.stat(apkPath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'APK not built yet' }));
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': 'attachment; filename="carrom-king-v1.0.apk"',
          'Content-Length': stat.size,
          'Cache-Control': 'no-cache'
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(apkPath).pipe(res);
      });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method not allowed');
      return;
    }

    serveStatic(reqPath, res);
  });

  const wsServer = attachWebSocketServer(httpServer, '/ws', (ws) => {
    const clientId = crypto.randomBytes(6).toString('hex');
    clients.set(ws, {
      id: clientId,
      profile: { id: clientId, name: 'Player', avatar: 0, lvl: 1, strikerSkin: 'filigree' },
      roomCode: null,
      seat: -1,
      role: null
    });

    ws.on('message', (data, isBinary) => {
      if (!isBinary) handleMessage(ws, data);
    });

    ws.on('close', () => {
      removeFromQueue(ws);
      leaveCurrentRoom(ws, true);
      clients.delete(ws);
    });
  });

  function close() {
    for (const room of rooms.values()) {
      clearRoomTimers(room);
    }
    rooms.clear();
    queue.length = 0;
    wsServer.closeAll();
    return new Promise((resolve) => {
      if (!httpServer.listening) return resolve();
      httpServer.close(() => resolve());
    });
  }

  return { httpServer, wsServer, rooms, close, log };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const srv = createCarromServer({ quiet: false });
  srv.httpServer.listen(port, host, () => {
    console.log(`Carrom King Online server listening on http://${host}:${port}`);
  });
}

module.exports = { createCarromServer };
