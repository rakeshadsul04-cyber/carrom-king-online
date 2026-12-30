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
const { createFirebaseStore } = require('./firebase-store.js');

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

function makeOtpCode(existingMap) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const otp = String(crypto.randomInt(100000, 1000000));
    if (!existingMap.has(otp)) return otp;
  }
  return String(100000 + (Date.now() % 900000));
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
  let adminPin = String(opts.adminPin || process.env.CARROM_ADMIN_PIN || '2468').trim();

  const clients = new Map();     // ws -> clientState
  const rooms = new Map();       // code -> room
  const otpSessions = new Map(); // otp -> { otp, code, ruleMode, arenaId, prize, hostPlays, allowSpectators, createdBy, createdAt, expiresAt, status, uses }
  const queue = [];              // array of { ws, ruleMode, arenaId, joinedAt }
  const challenges = new Map();  // challengeId -> { id, fromWs, toWs, ruleMode, arenaId, matchFormat, shotTimes, timer }

  function log() {
    if (!quiet) console.log.apply(console, arguments);
  }

  const firebaseStore = createFirebaseStore({ log, disableFirebase: !!opts.disableFirebase });
  if (firebaseStore.enabled) {
    firebaseStore.loadLeaderboard(leaderboard).then((remoteList) => {
      if (Array.isArray(remoteList) && remoteList.length) {
        leaderboard.splice(0, leaderboard.length, ...remoteList);
        log(`Loaded ${remoteList.length} leaderboard entries from Firestore`);
      }
    }).catch(() => {});
  }

  function recordMatchResult(winnerProfile, loserProfile, arenaId) {
    if (!winnerProfile) return;
    const arenaName = Engine.getArena(arenaId).name;
    const changed = [];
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
    changed.push(entry);
    if (loserProfile) {
      const lEntry = leaderboard.find((e) => e.name === loserProfile.name);
      if (lEntry) {
        lEntry.trophies = Math.max(1000, lEntry.trophies - 12);
        changed.push(lEntry);
      }
    }
    leaderboard.sort((a, b) => b.trophies - a.trophies);
    leaderboard.forEach((e, idx) => { e.rank = idx + 1; });
    if (leaderboard.length > 20) leaderboard.length = 20;

    if (firebaseStore.enabled) {
      firebaseStore.saveLeaderboardEntries(changed);
      firebaseStore.saveMatchRecord({
        id: `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        arenaId,
        winnerName: winnerProfile.name,
        loserName: loserProfile ? loserProfile.name : '',
        points: [entry.trophies, 0]
      });
    }
  }

  function clearRoomTimers(room) {
    if (room.simTimer) {
      clearInterval(room.simTimer);
      room.simTimer = null;
    }
    if (room.clockTimer) {
      clearInterval(room.clockTimer);
      room.clockTimer = null;
    }
    if (room.nextBoardTimer) {
      clearTimeout(room.nextBoardTimer);
      room.nextBoardTimer = null;
    }
    for (let s = 0; s < 2; s++) {
      if (room.disconnectTimers[s]) {
        clearTimeout(room.disconnectTimers[s]);
        room.disconnectTimers[s] = null;
      }
    }
  }

  function getRoomMetaPayload(room) {
    return {
      matchFormat: room.matchFormat || 'single',
      totalBoards: room.totalBoards || 0,
      durationSec: room.durationSec || 0,
      shotTimes: room.shotTimes ? [room.shotTimes[0], room.shotTimes[1]] : [0, 0],
      shotTimeLeft: room.shotTimeLeft || 0,
      matchTimeLeft: room.matchTimeLeft || 0,
      boardNum: room.boardNum || 1,
      seriesWins: room.seriesWins ? [room.seriesWins[0], room.seriesWins[1]] : [0, 0],
      seriesPoints: room.seriesPoints ? [room.seriesPoints[0], room.seriesPoints[1]] : [0, 0]
    };
  }

  function refreshOtpStatus(sess) {
    if (sess && sess.status === 'active' && Date.now() > sess.expiresAt) {
      sess.status = 'expired';
    }
  }

  function serializeOtp(sess) {
    refreshOtpStatus(sess);
    const room = rooms.get(sess.code);
    const seatsFilled = room ? ((room.sockets[0] ? 1 : 0) + (room.sockets[1] ? 1 : 0)) : 0;
    const playerNames = room ? room.players.filter(Boolean).map((p) => p.name) : [];
    const matchPhase = room && room.match ? room.match.phase : (room ? 'waiting' : 'closed');
    return {
      otp: sess.otp,
      code: sess.code,
      ruleMode: sess.ruleMode,
      arenaId: sess.arenaId,
      prize: sess.prize,
      matchFormat: sess.matchFormat || 'single',
      shotTimes: sess.shotTimes ? [sess.shotTimes[0], sess.shotTimes[1]] : [0, 0],
      hostPlays: !!sess.hostPlays,
      allowSpectators: sess.allowSpectators !== false,
      createdBy: sess.createdBy,
      createdAt: sess.createdAt,
      expiresAt: sess.expiresAt,
      status: sess.status,
      uses: sess.uses || 0,
      seatsFilled,
      playerNames,
      matchPhase
    };
  }

  function serializeOtpList() {
    const items = Array.from(otpSessions.values()).map(serializeOtp);
    items.sort((a, b) => b.createdAt - a.createdAt);
    return items.slice(0, 30);
  }

  function broadcastAdminState() {
    const payload = {
      type: 'ADMIN_OTP_LIST',
      passes: serializeOtpList(),
      activeRooms: rooms.size,
      onlinePlayers: clients.size
    };
    for (const [sock, cState] of clients.entries()) {
      if (cState && cState.isAdmin) sendJSON(sock, payload);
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

  function getClientStatus(ws, st) {
    if (st && st.roomCode) {
      const room = rooms.get(st.roomCode);
      if (room) {
        if (room.match && room.match.phase !== 'gameover') return 'in_match';
        if (!room.match) return 'waiting';
      }
    }
    if (queue.some((q) => q.ws === ws)) return 'searching';
    return 'online';
  }

  function buildOnlinePlayersList(query, selfWs) {
    const q = String(query || '').trim().toLowerCase();
    const order = { online: 0, searching: 1, waiting: 2, in_match: 3 };
    const list = [];
    for (const [sock, st] of clients.entries()) {
      if (!st || sock.readyState !== 1) continue;
      const p = st.profile || { id: st.id, name: 'Player', avatar: 0, lvl: 1, strikerSkin: 'filigree' };
      if (q && !String(p.name || '').toLowerCase().includes(q) && !String(st.id || '').toLowerCase().includes(q)) {
        continue;
      }
      const status = getClientStatus(sock, st);
      const room = st.roomCode ? rooms.get(st.roomCode) : null;
      const spectatable = status === 'in_match' && room && room.allowSpectators !== false;
      list.push({
        id: st.id,
        name: p.name,
        avatar: p.avatar || 0,
        lvl: p.lvl || 1,
        strikerSkin: p.strikerSkin || 'filigree',
        status,
        roomCode: spectatable ? st.roomCode : null,
        arenaId: room ? room.arenaId : null,
        ruleMode: room ? room.ruleMode : null,
        isSelf: sock === selfWs
      });
    }
    list.sort((a, b) => {
      const oa = order[a.status] !== undefined ? order[a.status] : 9;
      const ob = order[b.status] !== undefined ? order[b.status] : 9;
      if (oa !== ob) return oa - ob;
      return String(a.name).localeCompare(String(b.name));
    });
    return list;
  }

  function clearChallengesFor(ws) {
    for (const [cid, ch] of challenges.entries()) {
      if (ch.fromWs === ws || ch.toWs === ws) {
        if (ch.timer) clearTimeout(ch.timer);
        challenges.delete(cid);
        const other = ch.fromWs === ws ? ch.toWs : ch.fromWs;
        if (other && other.readyState === 1) {
          sendJSON(other, { type: 'CHALLENGE_EXPIRED', challengeId: cid });
        }
      }
    }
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
      if (room.otp) broadcastAdminState();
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
        room.matchEnded = true;
        clearRoomTimers(room);
        room.match.phase = 'gameover';
        room.match.winner = winSeat;
        const snap = room.match.getFullSnapshot();
        recordMatchResult(room.players[winSeat], room.players[prevSeat], room.arenaId);
        roomBroadcast(room, { type: 'TURN_STATE', summary: { outcome: 'forfeit', winner: winSeat, phase: 'gameover' }, snapshot: snap, ...getRoomMetaPayload(room) });
        roomBroadcast(room, { type: 'MATCH_OVER', winner: winSeat, reason: 'disconnect', snapshot: snap, ...getRoomMetaPayload(room) });
        if (room.otp) broadcastAdminState();
      }, reconnectGraceMs);
      room.disconnectTimers[prevSeat].unref();
    } else {
      room.sockets[prevSeat] = null;
      if (room.otp && !room.match) {
        room.players[prevSeat] = null;
        room.tokens[prevSeat] = null;
      }
      if (!room.sockets[0] && !room.sockets[1] && room.spectators.size === 0) {
        const otpSess = room.otp ? otpSessions.get(room.otp) : null;
        if (otpSess) refreshOtpStatus(otpSess);
        const keepOtpRoom = otpSess && otpSess.status === 'active' && (!room.match || room.match.phase !== 'gameover');
        if (!keepOtpRoom) {
          clearRoomTimers(room);
          rooms.delete(room.code);
        }
      } else if (room.match && room.match.phase !== 'gameover') {
        const winSeat = 1 - prevSeat;
        room.matchEnded = true;
        clearRoomTimers(room);
        room.match.phase = 'gameover';
        room.match.winner = winSeat;
        const snap = room.match.getFullSnapshot();
        recordMatchResult(room.players[winSeat], room.players[prevSeat], room.arenaId);
        roomBroadcast(room, { type: 'MATCH_OVER', winner: winSeat, reason: 'forfeit', snapshot: snap, ...getRoomMetaPayload(room) });
      }
      if (room.otp) broadcastAdminState();
    }
  }

  function finishTimedMatch(room) {
    if (!room.match || room.matchEnded) return;
    room.seriesPoints[0] += room.match.points[0] || 0;
    room.seriesPoints[1] += room.match.points[1] || 0;
    room.matchEnded = true;
    clearRoomTimers(room);
    const winner = room.seriesPoints[0] > room.seriesPoints[1]
      ? 0
      : (room.seriesPoints[1] > room.seriesPoints[0] ? 1 : (room.seriesWins[0] >= room.seriesWins[1] ? 0 : 1));
    room.match.phase = 'gameover';
    room.match.winner = winner;
    const snap = room.match.getFullSnapshot();
    recordMatchResult(room.players[winner], room.players[1 - winner], room.arenaId);
    roomBroadcast(room, {
      type: 'MATCH_OVER',
      winner,
      reason: 'time_up',
      snapshot: snap,
      ...getRoomMetaPayload(room)
    });
    if (room.otp) broadcastAdminState();
  }

  function startRoomClock(room) {
    if (room.clockTimer) {
      clearInterval(room.clockTimer);
      room.clockTimer = null;
    }
    const hasMatchClock = room.durationSec > 0;
    const hasShotClock = room.shotTimes[0] > 0 || room.shotTimes[1] > 0;
    if (!hasMatchClock && !hasShotClock) return;

    room.clockTimer = setInterval(() => {
      if (!room.match || room.matchEnded) {
        clearInterval(room.clockTimer);
        room.clockTimer = null;
        return;
      }

      if (hasMatchClock && room.matchTimeLeft > 0) {
        room.matchTimeLeft = Math.max(0, room.matchTimeLeft - 1);
        if (room.matchTimeLeft <= 0 && room.match.phase !== 'simulating') {
          finishTimedMatch(room);
          return;
        }
      }

      if (room.match.phase === 'aim') {
        const turnLimit = room.shotTimes[room.match.turn] || 0;
        if (turnLimit > 0) {
          room.shotTimeLeft = Math.max(0, (room.shotTimeLeft || turnLimit) - 1);
          if (room.shotTimeLeft <= 0) {
            const tRes = room.match.skipTurnTimeout();
            if (tRes.ok) {
              room.shotTimeLeft = room.shotTimes[room.match.turn] || 0;
              roomBroadcast(room, {
                type: 'TURN_TIMEOUT',
                timedOutSeat: tRes.timedOutSeat,
                nextTurn: tRes.nextTurn,
                snapshot: room.match.getFullSnapshot(),
                ...getRoomMetaPayload(room)
              });
              return;
            }
          }
        }
      }

      roomBroadcast(room, {
        type: 'CLOCK_SYNC',
        turn: room.match.turn,
        ...getRoomMetaPayload(room)
      });
    }, 1000);
    room.clockTimer.unref();
  }

  function startNextBoardInRoom(room) {
    room.nextBoardTimer = null;
    if (room.matchEnded || !rooms.has(room.code) || !room.sockets[0] || !room.sockets[1]) return;
    if (room.durationSec > 0 && room.matchTimeLeft <= 0) {
      finishTimedMatch(room);
      return;
    }
    room.boardNum += 1;
    const x2Pocket = Math.floor(Math.random() * 4);
    const startTurn = (room.boardNum - 1) % 2;
    room.match = new Engine.CarromMatch({
      ruleMode: room.ruleMode,
      arenaId: room.arenaId,
      x2Pocket,
      startTurn
    });
    room.shotTimeLeft = room.shotTimes[room.match.turn] || 0;
    roomBroadcast(room, {
      type: 'BOARD_START',
      snapshot: room.match.getFullSnapshot(),
      ...getRoomMetaPayload(room)
    });
  }

  function startMatchInRoom(room) {
    clearRoomTimers(room);
    room.boardNum = 1;
    room.seriesWins = [0, 0];
    room.seriesPoints = [0, 0];
    room.matchTimeLeft = room.durationSec;
    room.matchEnded = false;

    const x2Pocket = Math.floor(Math.random() * 4);
    room.match = new Engine.CarromMatch({
      ruleMode: room.ruleMode,
      arenaId: room.arenaId,
      x2Pocket,
      startTurn: 0
    });
    room.shotTimeLeft = room.shotTimes[0] || 0;
    room.rematchReady = [false, false];
    const snapshot = room.match.getFullSnapshot();
    const meta = getRoomMetaPayload(room);

    for (let s = 0; s < 2; s++) {
      const sock = room.sockets[s];
      if (!sock) continue;
      sendJSON(sock, {
        type: 'MATCH_START',
        code: room.code,
        otp: room.otp || null,
        prize: room.prize || 2000,
        role: 'player',
        seat: s,
        reconnectToken: room.tokens[s],
        ruleMode: room.ruleMode,
        arenaId: room.arenaId,
        players: room.players,
        snapshot,
        watchCount: room.spectators.size,
        ...meta
      });
    }
    for (const sp of room.spectators) {
      sendJSON(sp, {
        type: 'MATCH_START',
        code: room.code,
        otp: room.otp || null,
        prize: room.prize || 2000,
        role: 'spectator',
        seat: -1,
        ruleMode: room.ruleMode,
        arenaId: room.arenaId,
        players: room.players,
        snapshot,
        watchCount: room.spectators.size,
        ...meta
      });
    }
    startRoomClock(room);
    if (room.otp) broadcastAdminState();
  }

  function createRoom(ruleMode, arenaId, hostWs, hostProfile, extra) {
    const optsExtra = extra || {};
    const code = makeRoomCode(rooms);
    const validRule = (ruleMode === 'freestyle' || ruleMode === 'disc') ? ruleMode : 'classic';
    const validArena = Engine.getArena(arenaId).id;
    const fmt = Engine.getMatchFormat(optsExtra.matchFormat);
    const shotTimes = optsExtra.shotTimes !== undefined
      ? Engine.normalizeShotTimes(optsExtra.shotTimes)
      : [0, 0];
    const seatHost = !!(hostWs && optsExtra.hostPlays !== false);
    const token0 = seatHost ? crypto.randomBytes(16).toString('hex') : null;
    const room = {
      code,
      otp: optsExtra.otp || null,
      prize: Number.isFinite(optsExtra.prize) ? optsExtra.prize : 2000,
      allowSpectators: optsExtra.allowSpectators !== false,
      ruleMode: validRule,
      arenaId: validArena,
      matchFormat: fmt.id,
      totalBoards: fmt.totalBoards,
      durationSec: fmt.durationSec,
      shotTimes,
      shotTimeLeft: shotTimes[0] || 0,
      matchTimeLeft: fmt.durationSec,
      boardNum: 1,
      seriesWins: [0, 0],
      seriesPoints: [0, 0],
      matchEnded: false,
      sockets: [seatHost ? hostWs : null, null],
      players: [seatHost ? hostProfile : null, null],
      tokens: [token0, null],
      disconnected: [false, false],
      disconnectTimers: [null, null],
      spectators: new Set(),
      match: null,
      simTimer: null,
      clockTimer: null,
      nextBoardTimer: null,
      rematchReady: [false, false],
      createdAt: Date.now()
    };
    rooms.set(code, room);
    if (seatHost) {
      const st = clients.get(hostWs);
      st.roomCode = code;
      st.seat = 0;
      st.role = 'player';
    }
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
        if (snapshot.phase !== 'gameover') {
          room.shotTimeLeft = room.shotTimes[room.match.turn] || 0;
          roomBroadcast(room, {
            type: 'TURN_STATE',
            summary: res.summary,
            snapshot,
            ...getRoomMetaPayload(room)
          });
          if (room.durationSec > 0 && room.matchTimeLeft <= 0) {
            finishTimedMatch(room);
          }
          return;
        }

        roomBroadcast(room, {
          type: 'TURN_STATE',
          summary: res.summary,
          snapshot,
          ...getRoomMetaPayload(room)
        });
        if (snapshot.winner === 0 || snapshot.winner === 1) {
          room.seriesWins[snapshot.winner] += 1;
        }
        room.seriesPoints[0] += snapshot.points[0] || 0;
        room.seriesPoints[1] += snapshot.points[1] || 0;

        const moreBoards = (room.totalBoards > 1 && room.boardNum < room.totalBoards)
          || (room.durationSec > 0 && room.matchTimeLeft > 0);
        if (moreBoards) {
          roomBroadcast(room, {
            type: 'BOARD_OVER',
            boardWinner: snapshot.winner,
            nextBoardInMs: 3000,
            snapshot,
            ...getRoomMetaPayload(room)
          });
          if (room.nextBoardTimer) clearTimeout(room.nextBoardTimer);
          room.nextBoardTimer = setTimeout(() => startNextBoardInRoom(room), 3000);
          room.nextBoardTimer.unref();
        } else {
          room.matchEnded = true;
          clearRoomTimers(room);
          let overallWinner = snapshot.winner;
          if (room.totalBoards > 1) {
            overallWinner = room.seriesWins[0] > room.seriesWins[1]
              ? 0
              : (room.seriesWins[1] > room.seriesWins[0] ? 1 : (room.seriesPoints[0] >= room.seriesPoints[1] ? 0 : 1));
          } else if (room.durationSec > 0) {
            overallWinner = room.seriesPoints[0] > room.seriesPoints[1]
              ? 0
              : (room.seriesPoints[1] > room.seriesPoints[0] ? 1 : (room.seriesWins[0] >= room.seriesWins[1] ? 0 : 1));
          }
          if (overallWinner === 0 || overallWinner === 1) {
            recordMatchResult(room.players[overallWinner], room.players[1 - overallWinner], room.arenaId);
          }
          roomBroadcast(room, {
            type: 'MATCH_OVER',
            winner: overallWinner,
            reason: (room.durationSec > 0 && room.matchTimeLeft <= 0) ? 'time_up' : 'completed',
            snapshot,
            ...getRoomMetaPayload(room)
          });
          if (room.otp) broadcastAdminState();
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
        const room = createRoom(msg.ruleMode, msg.arenaId, ws, st.profile, {
          matchFormat: msg.matchFormat,
          shotTimes: msg.shotTimes
        });
        sendJSON(ws, {
          type: 'ROOM_CREATED',
          code: room.code,
          seat: 0,
          reconnectToken: room.tokens[0],
          ruleMode: room.ruleMode,
          arenaId: room.arenaId,
          ...getRoomMetaPayload(room)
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
            otp: room.otp || null,
            prize: room.prize || 2000,
            role: 'spectator',
            seat: -1,
            ruleMode: room.ruleMode,
            arenaId: room.arenaId,
            players: room.players,
            snapshot: room.match ? room.match.getFullSnapshot() : null,
            watchCount: room.spectators.size,
            ...getRoomMetaPayload(room)
          });
          roomBroadcast(room, { type: 'SPECTATOR_COUNT', watchCount: room.spectators.size });
          if (room.otp) broadcastAdminState();
        }
        break;
      }

      case 'QUEUE_JOIN': {
        leaveCurrentRoom(ws, false);
        removeFromQueue(ws);
        const ruleMode = (msg.ruleMode === 'freestyle' || msg.ruleMode === 'disc') ? msg.ruleMode : 'classic';
        const arenaId = Engine.getArena(msg.arenaId).id;
        const matchFormat = Engine.getMatchFormat(msg.matchFormat).id;
        const shotTimes = msg.shotTimes !== undefined ? Engine.normalizeShotTimes(msg.shotTimes) : [0, 0];

        // Pair with another waiting player matching ruleMode, arenaId & matchFormat
        const matchIdx = queue.findIndex(
          (q) => q.ws !== ws && q.ws.readyState === 1 && q.ruleMode === ruleMode && q.arenaId === arenaId && (q.matchFormat || 'single') === matchFormat
        );
        if (matchIdx !== -1) {
          const partner = queue.splice(matchIdx, 1)[0];
          const pState = clients.get(partner.ws);
          const room = createRoom(ruleMode, arenaId, partner.ws, pState.profile, {
            matchFormat,
            shotTimes: partner.shotTimes || shotTimes
          });
          room.sockets[1] = ws;
          room.players[1] = st.profile;
          room.tokens[1] = crypto.randomBytes(16).toString('hex');
          st.roomCode = room.code;
          st.seat = 1;
          st.role = 'player';
          startMatchInRoom(room);
        } else {
          queue.push({ ws, ruleMode, arenaId, matchFormat, shotTimes, joinedAt: Date.now() });
          sendJSON(ws, { type: 'QUEUE_STATUS', state: 'searching', ruleMode, arenaId, matchFormat, queueSize: queue.length });
        }
        break;
      }

      case 'QUEUE_LEAVE': {
        removeFromQueue(ws);
        sendJSON(ws, { type: 'QUEUE_STATUS', state: 'idle' });
        break;
      }

      case 'PLAYERS_LIST': {
        const query = String(msg.query || '').trim().slice(0, 40);
        sendJSON(ws, {
          type: 'PLAYERS_LIST',
          query,
          totalOnline: clients.size,
          players: buildOnlinePlayersList(query, ws)
        });
        break;
      }

      case 'CHALLENGE_PLAYER': {
        const targetId = String(msg.targetId || '').trim();
        let targetWs = null;
        let targetSt = null;
        for (const [sock, cState] of clients.entries()) {
          if (cState && cState.id === targetId && sock.readyState === 1) {
            targetWs = sock;
            targetSt = cState;
            break;
          }
        }
        if (!targetWs || !targetSt) {
          sendJSON(ws, { type: 'ERROR', code: 'PLAYER_NOT_FOUND', message: 'Player is no longer online' });
          return;
        }
        if (targetWs === ws) {
          sendJSON(ws, { type: 'ERROR', code: 'SELF_CHALLENGE', message: 'Cannot challenge yourself' });
          return;
        }
        if (targetSt.roomCode) {
          sendJSON(ws, { type: 'ERROR', code: 'PLAYER_BUSY', message: `${targetSt.profile.name} is currently in a room` });
          return;
        }
        const ruleMode = (msg.ruleMode === 'freestyle' || msg.ruleMode === 'disc') ? msg.ruleMode : 'classic';
        const arenaId = Engine.getArena(msg.arenaId).id;
        const matchFormat = Engine.getMatchFormat(msg.matchFormat).id;
        const shotTimes = msg.shotTimes !== undefined ? Engine.normalizeShotTimes(msg.shotTimes) : [0, 0];
        const challengeId = crypto.randomBytes(6).toString('hex');
        const expiresMs = 45000;
        const timer = setTimeout(() => {
          const ch = challenges.get(challengeId);
          if (!ch) return;
          challenges.delete(challengeId);
          sendJSON(ch.fromWs, { type: 'CHALLENGE_EXPIRED', challengeId });
          sendJSON(ch.toWs, { type: 'CHALLENGE_EXPIRED', challengeId });
        }, expiresMs);
        timer.unref();
        challenges.set(challengeId, {
          id: challengeId,
          fromWs: ws,
          toWs: targetWs,
          ruleMode,
          arenaId,
          matchFormat,
          shotTimes,
          timer
        });
        sendJSON(ws, {
          type: 'CHALLENGE_SENT',
          challengeId,
          targetId,
          targetName: targetSt.profile.name,
          ruleMode,
          arenaId,
          matchFormat,
          shotTimes
        });
        sendJSON(targetWs, {
          type: 'CHALLENGE_RECEIVED',
          challengeId,
          from: st.profile,
          ruleMode,
          arenaId,
          matchFormat,
          shotTimes,
          expiresMs
        });
        break;
      }

      case 'CHALLENGE_ACCEPT': {
        const challengeId = String(msg.challengeId || '').trim();
        const ch = challenges.get(challengeId);
        if (!ch || ch.toWs !== ws) {
          sendJSON(ws, { type: 'ERROR', code: 'CHALLENGE_EXPIRED', message: 'Challenge expired or invalid' });
          return;
        }
        if (ch.timer) clearTimeout(ch.timer);
        challenges.delete(challengeId);
        const fromSt = clients.get(ch.fromWs);
        if (!fromSt || ch.fromWs.readyState !== 1) {
          sendJSON(ws, { type: 'ERROR', code: 'PLAYER_NOT_FOUND', message: 'Challenger disconnected' });
          return;
        }
        removeFromQueue(ch.fromWs);
        removeFromQueue(ws);
        leaveCurrentRoom(ch.fromWs, false);
        leaveCurrentRoom(ws, false);
        const room = createRoom(ch.ruleMode, ch.arenaId, ch.fromWs, fromSt.profile, {
          matchFormat: ch.matchFormat,
          shotTimes: ch.shotTimes
        });
        room.sockets[1] = ws;
        room.players[1] = st.profile;
        room.tokens[1] = crypto.randomBytes(16).toString('hex');
        st.roomCode = room.code;
        st.seat = 1;
        st.role = 'player';
        startMatchInRoom(room);
        break;
      }

      case 'CHALLENGE_DECLINE': {
        const challengeId = String(msg.challengeId || '').trim();
        const ch = challenges.get(challengeId);
        if (!ch || ch.toWs !== ws) return;
        if (ch.timer) clearTimeout(ch.timer);
        challenges.delete(challengeId);
        sendJSON(ch.fromWs, {
          type: 'CHALLENGE_DECLINED',
          challengeId,
          byName: st.profile.name
        });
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
          otp: room.otp || null,
          prize: room.prize || 2000,
          ruleMode: room.ruleMode,
          arenaId: room.arenaId,
          players: room.players,
          snapshot: room.match ? room.match.getFullSnapshot() : null,
          watchCount: room.spectators.size,
          ...getRoomMetaPayload(room)
        });
        roomBroadcast(room, { type: 'OPPONENT_RECONNECTED', seat }, ws);
        break;
      }

      case 'REMATCH': {
        const room = st.roomCode ? rooms.get(st.roomCode) : null;
        if (!room || st.role !== 'player' || !room.match || (!room.matchEnded && room.match.phase !== 'gameover')) return;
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
        if (!room || st.role !== 'player' || !room.match || room.matchEnded || room.match.phase === 'gameover') return;
        room.matchEnded = true;
        clearRoomTimers(room);
        const winSeat = 1 - st.seat;
        room.match.phase = 'gameover';
        room.match.winner = winSeat;
        const snap = room.match.getFullSnapshot();
        recordMatchResult(room.players[winSeat], room.players[st.seat], room.arenaId);
        roomBroadcast(room, { type: 'MATCH_OVER', winner: winSeat, reason: 'forfeit', snapshot: snap, ...getRoomMetaPayload(room) });
        if (room.otp) broadcastAdminState();
        break;
      }

      case 'ROOM_LEAVE': {
        removeFromQueue(ws);
        leaveCurrentRoom(ws, false);
        break;
      }

      case 'ADMIN_AUTH': {
        if (st.failedAdminAttempts >= 10) {
          sendJSON(ws, { type: 'ERROR', code: 'TOO_MANY_ATTEMPTS', message: 'Too many failed PIN attempts. Reconnect to try again.' });
          return;
        }
        const pin = String(msg.pin || '').trim();
        if (pin !== adminPin) {
          st.failedAdminAttempts += 1;
          sendJSON(ws, { type: 'ERROR', code: 'INVALID_PIN', message: 'Invalid Admin PIN' });
          return;
        }
        st.isAdmin = true;
        st.failedAdminAttempts = 0;
        sendJSON(ws, {
          type: 'ADMIN_AUTH_OK',
          passes: serializeOtpList(),
          activeRooms: rooms.size,
          onlinePlayers: clients.size
        });
        break;
      }

      case 'ADMIN_SET_PIN': {
        if (!st.isAdmin) {
          sendJSON(ws, { type: 'ERROR', code: 'ADMIN_REQUIRED', message: 'Admin authentication required' });
          return;
        }
        const newPin = String(msg.newPin || '').trim();
        if (newPin.length < 4 || newPin.length > 12) {
          sendJSON(ws, { type: 'ERROR', code: 'INVALID_PIN', message: 'PIN must be 4 to 12 characters' });
          return;
        }
        adminPin = newPin;
        sendJSON(ws, { type: 'ADMIN_PIN_UPDATED', message: 'Admin PIN updated for this session' });
        break;
      }

      case 'ADMIN_LIST_OTPS': {
        if (!st.isAdmin) {
          sendJSON(ws, { type: 'ERROR', code: 'ADMIN_REQUIRED', message: 'Admin authentication required' });
          return;
        }
        sendJSON(ws, {
          type: 'ADMIN_OTP_LIST',
          passes: serializeOtpList(),
          activeRooms: rooms.size,
          onlinePlayers: clients.size
        });
        break;
      }

      case 'ADMIN_CREATE_OTP': {
        if (!st.isAdmin) {
          sendJSON(ws, { type: 'ERROR', code: 'ADMIN_REQUIRED', message: 'Admin authentication required' });
          return;
        }
        const rawPrize = Number(msg.prize);
        const prize = Number.isFinite(rawPrize) ? Math.max(500, Math.min(100000, Math.round(rawPrize))) : 2000;
        const rawExp = Number(msg.expiresMin);
        const expiresMin = Number.isFinite(rawExp) ? Math.max(5, Math.min(240, Math.round(rawExp))) : 30;
        const hostPlays = !!msg.hostPlays;
        const allowSpectators = msg.allowSpectators !== false;
        const matchFormat = Engine.getMatchFormat(msg.matchFormat).id;
        const shotTimes = msg.shotTimes !== undefined ? Engine.normalizeShotTimes(msg.shotTimes) : [0, 0];
        if (hostPlays) {
          removeFromQueue(ws);
          leaveCurrentRoom(ws, false);
        }
        const otp = makeOtpCode(otpSessions);
        const room = createRoom(
          msg.ruleMode,
          msg.arenaId,
          hostPlays ? ws : null,
          hostPlays ? st.profile : null,
          { otp, prize, allowSpectators, hostPlays, matchFormat, shotTimes }
        );
        const sess = {
          otp,
          code: room.code,
          ruleMode: room.ruleMode,
          arenaId: room.arenaId,
          prize: room.prize,
          matchFormat: room.matchFormat,
          shotTimes: [room.shotTimes[0], room.shotTimes[1]],
          hostPlays,
          allowSpectators,
          createdBy: st.profile.name,
          createdAt: Date.now(),
          expiresAt: Date.now() + expiresMin * 60 * 1000,
          status: 'active',
          uses: hostPlays ? 1 : 0
        };
        otpSessions.set(otp, sess);
        sendJSON(ws, {
          type: 'ADMIN_OTP_CREATED',
          pass: serializeOtp(sess),
          reconnectToken: hostPlays ? room.tokens[0] : null,
          passes: serializeOtpList()
        });
        broadcastAdminState();
        break;
      }

      case 'ADMIN_REVOKE_OTP': {
        if (!st.isAdmin) {
          sendJSON(ws, { type: 'ERROR', code: 'ADMIN_REQUIRED', message: 'Admin authentication required' });
          return;
        }
        const otp = String(msg.otp || '').replace(/\D/g, '').slice(0, 6);
        const sess = otpSessions.get(otp);
        if (!sess) {
          sendJSON(ws, { type: 'ERROR', code: 'OTP_NOT_FOUND', message: `OTP ${otp} not found` });
          return;
        }
        sess.status = 'revoked';
        const room = rooms.get(sess.code);
        if (room && !room.match && !room.sockets[0] && !room.sockets[1] && room.spectators.size === 0) {
          clearRoomTimers(room);
          rooms.delete(room.code);
        }
        sendJSON(ws, { type: 'ADMIN_OTP_REVOKED', otp, passes: serializeOtpList() });
        broadcastAdminState();
        break;
      }

      case 'OTP_JOIN': {
        const otp = String(msg.otp || '').replace(/\D/g, '').slice(0, 6);
        const sess = otpSessions.get(otp);
        if (!sess) {
          sendJSON(ws, { type: 'ERROR', code: 'OTP_INVALID', message: 'Invalid 6-digit Game OTP' });
          return;
        }
        refreshOtpStatus(sess);
        if (sess.status === 'revoked') {
          sendJSON(ws, { type: 'ERROR', code: 'OTP_REVOKED', message: 'This Game OTP was revoked by Admin' });
          return;
        }
        if (sess.status === 'expired') {
          sendJSON(ws, { type: 'ERROR', code: 'OTP_EXPIRED', message: 'This Game OTP has expired' });
          return;
        }
        const room = rooms.get(sess.code);
        if (!room) {
          sendJSON(ws, { type: 'ERROR', code: 'OTP_CLOSED', message: 'Room for this OTP has closed' });
          return;
        }
        if (room.sockets[0] === ws || room.sockets[1] === ws) {
          sendJSON(ws, {
            type: 'OTP_WAITING',
            otp: sess.otp,
            code: room.code,
            seat: st.seat,
            ruleMode: room.ruleMode,
            arenaId: room.arenaId,
            prize: room.prize,
            expiresAt: sess.expiresAt,
            ...getRoomMetaPayload(room)
          });
          return;
        }
        removeFromQueue(ws);
        leaveCurrentRoom(ws, false);

        if (!room.match && !room.sockets[0]) {
          room.sockets[0] = ws;
          room.players[0] = st.profile;
          room.tokens[0] = crypto.randomBytes(16).toString('hex');
          st.roomCode = room.code;
          st.seat = 0;
          st.role = 'player';
          sess.uses += 1;
          sendJSON(ws, {
            type: 'OTP_WAITING',
            otp: sess.otp,
            code: room.code,
            seat: 0,
            reconnectToken: room.tokens[0],
            ruleMode: room.ruleMode,
            arenaId: room.arenaId,
            prize: room.prize,
            expiresAt: sess.expiresAt,
            ...getRoomMetaPayload(room)
          });
          broadcastAdminState();
        } else if (!room.match && !room.sockets[1]) {
          room.sockets[1] = ws;
          room.players[1] = st.profile;
          room.tokens[1] = crypto.randomBytes(16).toString('hex');
          st.roomCode = room.code;
          st.seat = 1;
          st.role = 'player';
          sess.uses += 1;
          startMatchInRoom(room);
          broadcastAdminState();
        } else if (sess.allowSpectators) {
          room.spectators.add(ws);
          st.roomCode = room.code;
          st.seat = -1;
          st.role = 'spectator';
          sess.uses += 1;
          sendJSON(ws, {
            type: 'MATCH_START',
            code: room.code,
            otp: room.otp || null,
            prize: room.prize || 2000,
            role: 'spectator',
            seat: -1,
            ruleMode: room.ruleMode,
            arenaId: room.arenaId,
            players: room.players,
            snapshot: room.match ? room.match.getFullSnapshot() : null,
            watchCount: room.spectators.size,
            ...getRoomMetaPayload(room)
          });
          roomBroadcast(room, { type: 'SPECTATOR_COUNT', watchCount: room.spectators.size });
          broadcastAdminState();
        } else {
          sendJSON(ws, { type: 'ERROR', code: 'OTP_FULL', message: 'This OTP match is full (spectators disabled)' });
        }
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
      const activeOtps = Array.from(otpSessions.values()).filter((s) => {
        refreshOtpStatus(s);
        return s.status === 'active';
      }).length;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        activeRooms: rooms.size,
        onlinePlayers: clients.size,
        queueSize: queue.length,
        activeOtps,
        firestoreEnabled: firebaseStore.enabled
      }));
      return;
    }

    if (reqPath === '/firebase-applet-config.json') {
      if (!firebaseStore.config) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Firebase config not present' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify(firebaseStore.config));
      return;
    }

    if (reqPath === '/api/otp/validate') {
      const otp = String(reqUrl.searchParams.get('otp') || '').replace(/\D/g, '').slice(0, 6);
      const sess = otpSessions.get(otp);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      if (!sess) {
        res.end(JSON.stringify({ ok: true, valid: false, reason: 'invalid' }));
        return;
      }
      refreshOtpStatus(sess);
      if (sess.status !== 'active') {
        res.end(JSON.stringify({ ok: true, valid: false, reason: sess.status }));
        return;
      }
      const room = rooms.get(sess.code);
      if (!room) {
        res.end(JSON.stringify({ ok: true, valid: false, reason: 'closed' }));
        return;
      }
      const seatsFilled = (room.sockets[0] ? 1 : 0) + (room.sockets[1] ? 1 : 0);
      res.end(JSON.stringify({
        ok: true,
        valid: true,
        otp: sess.otp,
        code: sess.code,
        ruleMode: sess.ruleMode,
        arenaId: sess.arenaId,
        prize: sess.prize,
        seatsFilled,
        allowSpectators: sess.allowSpectators !== false,
        expiresAt: sess.expiresAt
      }));
      return;
    }

    if (reqPath === '/api/leaderboard') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, leaderboard }));
      return;
    }

    if (reqPath === '/api/players') {
      const q = String(reqUrl.searchParams.get('q') || '').trim().slice(0, 40);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify({ ok: true, totalOnline: clients.size, players: buildOnlinePlayersList(q, null) }));
      return;
    }

    if (reqPath === '/download/carrom-king.apk') {
      const v15Path = path.resolve(__dirname, '../dist/carrom-king-v1.5.apk');
      const v14Path = path.resolve(__dirname, '../dist/carrom-king-v1.4.apk');
      const apkPath = fs.existsSync(v15Path) ? v15Path : v14Path;
      const dlName = fs.existsSync(v15Path) ? 'carrom-king-v1.5.apk' : 'carrom-king-v1.4.apk';
      fs.stat(apkPath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'APK not built yet' }));
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': `attachment; filename="${dlName}"`,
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
      role: null,
      isAdmin: false,
      failedAdminAttempts: 0
    });

    ws.on('message', (data, isBinary) => {
      if (!isBinary) handleMessage(ws, data);
    });

    ws.on('close', () => {
      clearChallengesFor(ws);
      removeFromQueue(ws);
      leaveCurrentRoom(ws, true);
      clients.delete(ws);
    });
  });

  function close() {
    for (const room of rooms.values()) {
      clearRoomTimers(room);
    }
    for (const ch of challenges.values()) {
      if (ch.timer) clearTimeout(ch.timer);
    }
    challenges.clear();
    rooms.clear();
    otpSessions.clear();
    queue.length = 0;
    wsServer.closeAll();
    return new Promise((resolve) => {
      if (!httpServer.listening) return resolve();
      httpServer.close(() => resolve());
    });
  }

  return { httpServer, wsServer, rooms, otpSessions, close, log };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  const host = process.env.K_SERVICE ? '0.0.0.0' : (process.env.HOST || '127.0.0.1');
  const srv = createCarromServer({ quiet: false });
  srv.httpServer.listen(port, host, () => {
    console.log(`Carrom King Online server listening on http://${host}:${port}`);
  });
}

module.exports = { createCarromServer };
