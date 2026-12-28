/* =========================================================
   Carrom King Online — Automated Engine & Multiplayer Test Suite
   Uses Node.js 22 built-in WebSocket, http, and assert.
   ========================================================= */
'use strict';

const assert = require('assert');
const http = require('http');
const Engine = require('../shared/engine.js');
const { createCarromServer } = require('../server/server.js');

function httpGetJSON(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => body += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(body) }); }
        catch (e) { reject(new Error(`Invalid JSON (${res.statusCode}): ${body}`)); }
      });
    }).on('error', reject);
  });
}

class TestClient {
  constructor(url) {
    this.url = url;
    this.ws = new WebSocket(url);
    this.queue = [];
    this.waiters = [];
    this.openPromise = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (err) => reject(err), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
      const idx = this.waiters.findIndex(w => w.pred(msg));
      if (idx !== -1) {
        const [w] = this.waiters.splice(idx, 1);
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        this.queue.push(msg);
      }
    });
  }

  async ready() {
    await this.openPromise;
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  waitFor(pred, timeoutMs = 6000, label = 'message') {
    const idx = this.queue.findIndex(pred);
    if (idx !== -1) {
      const [msg] = this.queue.splice(idx, 1);
      return Promise.resolve(msg);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const wi = this.waiters.indexOf(w);
        if (wi !== -1) this.waiters.splice(wi, 1);
        reject(new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`));
      }, timeoutMs);
      const w = { pred, resolve, timer };
      this.waiters.push(w);
    });
  }

  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

function testDeterministicEngineAndRules() {
  console.log('1) Testing deterministic physics & all 3 rule modes...');

  // Determinism check: identical shot produces bit-identical final snapshot
  const m1 = new Engine.CarromMatch({ ruleMode: 'classic', arenaId: 'mumbai', x2Pocket: 1 });
  const m2 = new Engine.CarromMatch({ ruleMode: 'classic', arenaId: 'mumbai', x2Pocket: 1 });
  assert.strictEqual(m1.pieces.length, 20, 'Classic rack should have 1Q + 9W + 9B + 1S = 20 pieces');
  m1.strike(0, 0.08, -1, 0.9);
  m2.strike(0, 0.08, -1, 0.9);
  for (let i = 0; i < 600; i++) {
    const r1 = m1.step(Engine.FIXED_DT);
    const r2 = m2.step(Engine.FIXED_DT);
    if (r1.settled || r2.settled) {
      assert.strictEqual(r1.settled, r2.settled);
      break;
    }
  }
  assert.deepStrictEqual(m1.getFullSnapshot(), m2.getFullSnapshot(), 'Engine must be 100% deterministic');

  // Invalid turn rejection
  assert.strictEqual(m1.strike(1 - m1.turn, 0, -1, 0.5).ok, false, 'Out-of-turn strike must be rejected');

  // Classic Queen pending -> uncovered returns Queen
  const mq = new Engine.CarromMatch({ ruleMode: 'classic', x2Pocket: -1 });
  mq.turnEvents.queen = true;
  mq.queen.state = 'pocketed';
  const sq1 = mq.resolveTurn();
  assert.strictEqual(mq.queenState, 'pending_cover');
  assert.strictEqual(mq.queenOwner, 0);
  assert.strictEqual(sq1.keepTurn, true);
  // Miss next shot -> Queen returns to center
  mq.turnEvents = mq._emptyTurnEvents();
  const sq2 = mq.resolveTurn();
  assert.strictEqual(mq.queenState, 'board');
  assert.strictEqual(mq.queen.state, 'active');
  assert.strictEqual(sq2.nextTurn, 1);

  // Classic Queen covered (+50 pts)
  const mc = new Engine.CarromMatch({ ruleMode: 'classic', x2Pocket: -1 });
  mc.turnEvents.queen = true;
  mc.turnEvents.white = 1;
  mc.queen.state = 'pocketed';
  mc.pieces.find(p => p.kind === 'white').state = 'pocketed';
  mc.resolveTurn();
  assert.strictEqual(mc.queenState, 'covered');
  assert.strictEqual(mc.queenOwner, 0);
  assert.strictEqual(mc.points[0], 50, 'Covering Queen should grant +50 bonus');

  // Striker foul returns coin and deducts 20 pts
  mc.points[0] = 70;
  mc.turnEvents = mc._emptyTurnEvents();
  mc.turnEvents.foul = true;
  const sf = mc.resolveTurn();
  assert.strictEqual(sf.keepTurn, false);
  assert.strictEqual(mc.points[0], 50);
  assert.strictEqual(mc.coinsPotted[0], 0);

  // Freestyle mode: white +20, black +10, reaches 120 target -> gameover
  const mf = new Engine.CarromMatch({ ruleMode: 'freestyle', x2Pocket: -1 });
  mf.points[0] = 110;
  mf.turnEvents = mf._emptyTurnEvents();
  mf.turnEvents.pocketedAny = 1;
  mf.points[0] += 10;
  mf.resolveTurn();
  assert.strictEqual(mf.phase, 'gameover');
  assert.strictEqual(mf.winner, 0);

  // Disc pool mode: no Queen (19 pieces), clearing 9 white coins wins
  const md = new Engine.CarromMatch({ ruleMode: 'disc', x2Pocket: -1 });
  assert.strictEqual(md.pieces.length, 19, 'Disc pool rack should have 9W + 9B + 1S = 19 pieces');
  assert.strictEqual(md.queen, null);
  md.pieces.filter(p => p.kind === 'white').forEach(p => { p.state = 'pocketed'; });
  md.resolveTurn();
  assert.strictEqual(md.phase, 'gameover');
  assert.strictEqual(md.winner, 0);

  console.log('   ✓ Deterministic physics, classic, freestyle, disc, queen & foul passed');
}

async function runTests() {
  testDeterministicEngineAndRules();

  const srv = createCarromServer({ quiet: true, reconnectGraceMs: 5000 });
  await new Promise((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
  const port = srv.httpServer.address().port;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;
  const httpBase = `http://127.0.0.1:${port}`;

  try {
    // 2) HTTP health & leaderboard checks
    console.log('2) Testing HTTP /api/health & /api/leaderboard...');
    const health = await httpGetJSON(`${httpBase}/api/health`);
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.json.ok, true);
    const lb = await httpGetJSON(`${httpBase}/api/leaderboard`);
    assert.strictEqual(lb.status, 200);
    assert.ok(Array.isArray(lb.json.leaderboard) && lb.json.leaderboard.length >= 5);
    console.log('   ✓ Health and leaderboard endpoints passed');

    // 3) Private Room 2-client WebSocket match + sync + chat + emoji + RTT + invalid strike guard
    console.log('3) Testing real 2-client Private Room match & live physics sync...');
    const c1 = new TestClient(wsUrl);
    const c2 = new TestClient(wsUrl);
    await Promise.all([c1.ready(), c2.ready()]);

    c1.send({ type: 'HELLO', name: 'Rohan_Test', avatar: 0, lvl: 10, strikerSkin: 'filigree' });
    c2.send({ type: 'HELLO', name: 'Arun_Test', avatar: 1, lvl: 12, strikerSkin: 'emerald' });
    await Promise.all([
      c1.waitFor(m => m.type === 'WELCOME'),
      c2.waitFor(m => m.type === 'WELCOME')
    ]);

    // RTT ping
    c1.send({ type: 'PING', t: 123456 });
    const pong = await c1.waitFor(m => m.type === 'PONG');
    assert.strictEqual(pong.t, 123456);

    // Host creates room
    c1.send({ type: 'ROOM_CREATE', ruleMode: 'classic', arenaId: 'mumbai' });
    const created = await c1.waitFor(m => m.type === 'ROOM_CREATED');
    const code = created.code;
    const token1 = created.reconnectToken;
    assert.ok(code && code.startsWith('CK'));

    // Guest joins room
    c2.send({ type: 'ROOM_JOIN', code });
    const [start1, start2] = await Promise.all([
      c1.waitFor(m => m.type === 'MATCH_START'),
      c2.waitFor(m => m.type === 'MATCH_START')
    ]);
    assert.strictEqual(start1.seat, 0);
    assert.strictEqual(start2.seat, 1);
    assert.strictEqual(start1.code, code);

    // Spectator joins room
    const spec = new TestClient(wsUrl);
    await spec.ready();
    spec.send({ type: 'HELLO', name: 'Watcher_1', avatar: 2, lvl: 5 });
    await spec.waitFor(m => m.type === 'WELCOME');
    spec.send({ type: 'ROOM_JOIN', code });
    const specStart = await spec.waitFor(m => m.type === 'MATCH_START');
    assert.strictEqual(specStart.role, 'spectator');
    const specCount = await c1.waitFor(m => m.type === 'SPECTATOR_COUNT');
    assert.strictEqual(specCount.watchCount, 1);

    // Out-of-turn strike rejection (seat 1 tries to shoot on seat 0's turn)
    c2.send({ type: 'STRIKE', sx: 0, dx: 0, dz: 1, power: 0.7 });
    const err = await c2.waitFor(m => m.type === 'ERROR');
    assert.strictEqual(err.code, 'INVALID_STRIKE');

    // Slide sync
    c1.send({ type: 'SLIDE', x: 1.75 });
    const slideMsg = await c2.waitFor(m => m.type === 'SLIDE');
    assert.strictEqual(slideMsg.x, 1.75);

    // Chat & Emoji relay
    c1.send({ type: 'CHAT', text: 'Good luck!' });
    const chatMsg = await c2.waitFor(m => m.type === 'CHAT');
    assert.strictEqual(chatMsg.text, 'Good luck!');
    c2.send({ type: 'EMOJI', emoji: '🔥' });
    const emojiMsg = await c1.waitFor(m => m.type === 'EMOJI');
    assert.strictEqual(emojiMsg.emoji, '🔥');

    // Authoritative strike -> physics frames -> turn settle on BOTH clients & spectator
    c1.send({ type: 'STRIKE', sx: 0, dx: 0.05, dz: -1, power: 0.85 });
    await Promise.all([
      c1.waitFor(m => m.type === 'STRIKE_STARTED'),
      c2.waitFor(m => m.type === 'STRIKE_STARTED'),
      spec.waitFor(m => m.type === 'STRIKE_STARTED')
    ]);
    await Promise.all([
      c1.waitFor(m => m.type === 'PHYSICS_FRAME' && Array.isArray(m.frame) && m.frame.length === 20),
      c2.waitFor(m => m.type === 'PHYSICS_FRAME' && Array.isArray(m.frame) && m.frame.length === 20)
    ]);
    const [ts1, ts2] = await Promise.all([
      c1.waitFor(m => m.type === 'TURN_STATE', 12000, 'TURN_STATE c1'),
      c2.waitFor(m => m.type === 'TURN_STATE', 12000, 'TURN_STATE c2')
    ]);
    assert.deepStrictEqual(ts1.snapshot, ts2.snapshot, 'Both clients must receive identical authoritative settled snapshot');
    console.log('   ✓ Private room, spectator, invalid strike guard, slide/chat/emoji & authoritative physics sync passed');

    // 4) Mid-match disconnect & RECONNECT recovery
    console.log('4) Testing mid-match disconnect & RECONNECT state recovery...');
    c1.close();
    const discMsg = await c2.waitFor(m => m.type === 'OPPONENT_DISCONNECTED');
    assert.strictEqual(discMsg.seat, 0);

    const c1b = new TestClient(wsUrl);
    await c1b.ready();
    c1b.send({ type: 'RECONNECT', code, reconnectToken: token1 });
    const [restored, oppReconn] = await Promise.all([
      c1b.waitFor(m => m.type === 'MATCH_RESTORED'),
      c2.waitFor(m => m.type === 'OPPONENT_RECONNECTED')
    ]);
    assert.strictEqual(restored.seat, 0);
    assert.strictEqual(restored.snapshot.shotCount, ts1.snapshot.shotCount);
    assert.strictEqual(oppReconn.seat, 0);
    console.log('   ✓ Disconnect & reconnect recovery passed');

    c1b.close(); c2.close(); spec.close();

    // 5) Quick Matchmaking Queue pairs 2 real clients automatically
    console.log('5) Testing Quick Matchmaking queue pairing...');
    const q1 = new TestClient(wsUrl);
    const q2 = new TestClient(wsUrl);
    await Promise.all([q1.ready(), q2.ready()]);
    q1.send({ type: 'HELLO', name: 'QueueA', avatar: 0, lvl: 8 });
    q2.send({ type: 'HELLO', name: 'QueueB', avatar: 3, lvl: 9 });
    await Promise.all([
      q1.waitFor(m => m.type === 'WELCOME'),
      q2.waitFor(m => m.type === 'WELCOME')
    ]);

    q1.send({ type: 'QUEUE_JOIN', ruleMode: 'freestyle', arenaId: 'delhi' });
    const qs = await q1.waitFor(m => m.type === 'QUEUE_STATUS');
    assert.strictEqual(qs.state, 'searching');
    q2.send({ type: 'QUEUE_JOIN', ruleMode: 'freestyle', arenaId: 'delhi' });
    const [qm1, qm2] = await Promise.all([
      q1.waitFor(m => m.type === 'MATCH_START'),
      q2.waitFor(m => m.type === 'MATCH_START')
    ]);
    assert.strictEqual(qm1.code, qm2.code);
    assert.strictEqual(qm1.ruleMode, 'freestyle');
    assert.strictEqual(qm1.arenaId, 'delhi');
    q1.close(); q2.close();
    console.log('   ✓ Quick Matchmaking queue passed');

    console.log('\nALL MULTIPLAYER & ENGINE TESTS PASSED!');
  } finally {
    await srv.close();
  }
}

runTests().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
