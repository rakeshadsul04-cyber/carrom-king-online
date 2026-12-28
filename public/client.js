/* =========================================================
   Carrom King Online — Handcrafted Canvas Client & Netcode
   Supports: vs AI (3 difficulties), Pass & Play 2P,
   Online Quick Match, Private Rooms, Spectators & Chat.
   ========================================================= */
(function () {
  'use strict';

  const Engine = window.CarromEngine;
  const AudioFX = window.CarromAudio;

  // Board canvas geometry in virtual square pixels (scaled by DPR)
  const CANVAS_SIZE = 900;
  const FRAME_PX = 68;
  const PLAY_PX = CANVAS_SIZE - FRAME_PX * 2;
  const WORLD_SPAN = Engine.BOARD_HALF * 2;
  const PX_PER_UNIT = PLAY_PX / WORLD_SPAN;
  const HALF_CANVAS = CANVAS_SIZE / 2;

  const STORAGE_PREFS = 'carrom_king_prefs_v1';
  const STORAGE_PROGRESS = 'carrom_king_progress_v1';
  const IS_ANDROID_APP = location.protocol === 'file:' || !!window.AndroidBridge;

  function haptic(ms) {
    try {
      if (window.AndroidBridge && typeof window.AndroidBridge.vibrate === 'function') {
        window.AndroidBridge.vibrate(ms || 15);
      }
    } catch (_) {}
  }

  // DOM helpers
  const $ = (id) => document.getElementById(id);
  const canvas = $('boardCanvas');
  const ctx = canvas.getContext('2d');
  const boardWrap = $('boardWrap');
  const strikerSlider = $('strikerSlider');

  // Offscreen cached board surface
  let boardCache = null;
  let boardCacheKey = '';

  // User preferences
  let prefs = {
    name: 'Champion',
    ruleMode: 'classic',
    arenaId: 'mumbai',
    aiDiff: 'pro',
    strikerSkin: 'filigree',
    lanServerUrl: ''
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_PREFS) || '{}');
    if (saved && typeof saved === 'object') {
      prefs = Object.assign(prefs, saved);
    }
  } catch (_) {}

  function savePrefs() {
    try { localStorage.setItem(STORAGE_PREFS, JSON.stringify(prefs)); } catch (_) {}
  }

  // Persisted solo progress (cups won, best trick-shot stars, matches won)
  let progress = {
    cupsWon: 0,
    matchesWon: 0,
    challengeStars: {}
  };
  try {
    const savedProg = JSON.parse(localStorage.getItem(STORAGE_PROGRESS) || '{}');
    if (savedProg && typeof savedProg === 'object') {
      progress.cupsWon = Number(savedProg.cupsWon) || 0;
      progress.matchesWon = Number(savedProg.matchesWon) || 0;
      progress.challengeStars = (savedProg.challengeStars && typeof savedProg.challengeStars === 'object') ? savedProg.challengeStars : {};
    }
  } catch (_) {}

  function saveProgress() {
    try { localStorage.setItem(STORAGE_PROGRESS, JSON.stringify(progress)); } catch (_) {}
  }

  function getTotalChallengeStars() {
    let sum = 0;
    (Engine.TRICK_SHOTS || []).forEach((c) => {
      sum += Number(progress.challengeStars[c.id]) || 0;
    });
    return sum;
  }

  // Runtime state
  let mode = 'ai'; // 'ai' | 'local' | 'online' | 'spectator' | 'challenge'
  let tournamentActive = false;
  let tournamentRound = 0; // 1..3 when tournamentActive
  let activeChallengeId = null;
  let match = new Engine.CarromMatch({
    ruleMode: prefs.ruleMode,
    arenaId: prefs.arenaId,
    x2Pocket: 1
  });
  let players = [
    { name: prefs.name || 'You', strikerSkin: prefs.strikerSkin, avatar: 0 },
    { name: 'AI Pro', strikerSkin: 'obsidian', avatar: 1 }
  ];
  let mySeat = 0; // 0 or 1 in online; -1 in spectator
  let flipView = false;
  let roomCode = null;
  let reconnectToken = null;
  let watchCount = 0;
  let rttMs = null;

  // WebSocket state
  let ws = null;
  let wsOpen = false;
  let pingTimer = null;
  let searchingQueue = false;
  let customWsUrl = prefs.lanServerUrl || '';

  // Aiming & interaction
  let draggingAim = false;
  let aimDx = 0;
  let aimDz = -1;
  let aimPower = 0;
  let pointerId = null;
  let remoteAim = null; // { seat, dx, dz, power, aiming }
  let aiTimer = null;
  let aiSlideAnim = null;

  // Visual FX
  const particles = [];
  const dropAnims = [];
  const floatTexts = [];
  let shakeTime = 0;
  let shakeMag = 0;
  let lastFrameTime = performance.now();
  let accumulator = 0;
  let toastTimer = null;
  let lastSlideSend = 0;
  let lastAimSend = 0;

  // Coordinate conversions (world <-> canvas virtual pixels)
  function wToC(wx, wz) {
    const sx = flipView ? -wx : wx;
    const sz = flipView ? -wz : wz;
    return {
      x: HALF_CANVAS + sx * PX_PER_UNIT,
      y: HALF_CANVAS + sz * PX_PER_UNIT
    };
  }

  function cToW(cx, cy) {
    const lx = (cx - HALF_CANVAS) / PX_PER_UNIT;
    const lz = (cy - HALF_CANVAS) / PX_PER_UNIT;
    return {
      x: flipView ? -lx : lx,
      z: flipView ? -lz : lz
    };
  }

  function pointerToCanvas(ev) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_SIZE / Math.max(1, rect.width);
    const scaleY = CANVAS_SIZE / Math.max(1, rect.height);
    return {
      x: (ev.clientX - rect.left) * scaleX,
      y: (ev.clientY - rect.top) * scaleY
    };
  }

  function canLocalControl() {
    if (match.phase !== 'aim') return false;
    if (mode === 'spectator') return false;
    if (mode === 'online') return match.turn === mySeat;
    if (mode === 'ai' || mode === 'challenge') return match.turn === 0;
    return true; // local 2P
  }

  // Deterministic pseudo-random helper for woodgrain texture
  function hashNoise(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  // ---------- Handcrafted Board Cache Renderer ----------
  function ensureBoardCache() {
    const arena = Engine.getArena(match.arenaId);
    const key = `${arena.id}:${match.x2Pocket}:${flipView ? 1 : 0}`;
    if (boardCache && boardCacheKey === key) return boardCache;

    boardCacheKey = key;
    if (!boardCache) {
      boardCache = document.createElement('canvas');
      boardCache.width = CANVAS_SIZE;
      boardCache.height = CANVAS_SIZE;
    }
    const g = boardCache.getContext('2d');
    g.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    // 1) Outer rosewood / teak mitered frame
    const frameR = 30;
    g.save();
    roundRectPath(g, 0, 0, CANVAS_SIZE, CANVAS_SIZE, frameR);
    g.clip();

    const fGrad = g.createLinearGradient(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    fGrad.addColorStop(0, arena.frameMid);
    fGrad.addColorStop(0.5, arena.frameOuter);
    fGrad.addColorStop(1, arena.frameInner);
    g.fillStyle = fGrad;
    g.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    // Frame subtle woodgrain lines on all 4 rails
    g.save();
    g.globalAlpha = 0.12;
    g.strokeStyle = '#0e0704';
    for (let i = 0; i < 65; i++) {
      const y = (i / 65) * CANVAS_SIZE;
      g.lineWidth = 1 + hashNoise(i) * 1.4;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(
        CANVAS_SIZE * 0.33, y + (hashNoise(i + 11) - 0.5) * 16,
        CANVAS_SIZE * 0.66, y + (hashNoise(i + 23) - 0.5) * 16,
        CANVAS_SIZE, y
      );
      g.stroke();
    }
    g.restore();

    // Miter seams at 4 corners
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, 0); g.lineTo(FRAME_PX, FRAME_PX);
    g.moveTo(CANVAS_SIZE, 0); g.lineTo(CANVAS_SIZE - FRAME_PX, FRAME_PX);
    g.moveTo(CANVAS_SIZE, CANVAS_SIZE); g.lineTo(CANVAS_SIZE - FRAME_PX, CANVAS_SIZE - FRAME_PX);
    g.moveTo(0, CANVAS_SIZE); g.lineTo(FRAME_PX, CANVAS_SIZE - FRAME_PX);
    g.stroke();

    // Frame inner bevel highlight & outer rim polish
    g.strokeStyle = 'rgba(255, 224, 166, 0.22)';
    g.lineWidth = 3;
    roundRectPath(g, 3, 3, CANVAS_SIZE - 6, CANVAS_SIZE - 6, frameR - 2);
    g.stroke();

    // Brass inlaid corner L-brackets
    const bLen = 84;
    const bW = 10;
    const bOff = 12;
    g.fillStyle = arena.brassColor;
    g.strokeStyle = 'rgba(55, 32, 8, 0.55)';
    g.lineWidth = 1.5;
    const drawBracket = (rot) => {
      g.save();
      g.translate(HALF_CANVAS, HALF_CANVAS);
      g.rotate(rot);
      g.translate(-HALF_CANVAS, -HALF_CANVAS);
      g.beginPath();
      g.moveTo(bOff, bOff + bLen);
      g.lineTo(bOff, bOff + 8);
      g.quadraticCurveTo(bOff, bOff, bOff + 8, bOff);
      g.lineTo(bOff + bLen, bOff);
      g.lineTo(bOff + bLen, bOff + bW);
      g.lineTo(bOff + bW + 4, bOff + bW);
      g.quadraticCurveTo(bOff + bW, bOff + bW, bOff + bW, bOff + bW + 4);
      g.lineTo(bOff + bW, bOff + bLen);
      g.closePath();
      const bg = g.createLinearGradient(bOff, bOff, bOff + bLen, bOff + bLen);
      bg.addColorStop(0, '#fff0c2');
      bg.addColorStop(0.5, arena.brassColor);
      bg.addColorStop(1, '#8c6420');
      g.fillStyle = bg;
      g.fill();
      g.stroke();
      // Small brass rivets
      g.fillStyle = '#5c3c12';
      g.beginPath();
      g.arc(bOff + 28, bOff + bW / 2, 2.2, 0, Math.PI * 2);
      g.arc(bOff + bW / 2, bOff + 28, 2.2, 0, Math.PI * 2);
      g.arc(bOff + bLen - 12, bOff + bW / 2, 2.2, 0, Math.PI * 2);
      g.arc(bOff + bW / 2, bOff + bLen - 12, 2.2, 0, Math.PI * 2);
      g.fill();
      g.restore();
    };
    drawBracket(0);
    drawBracket(Math.PI * 0.5);
    drawBracket(Math.PI);
    drawBracket(Math.PI * 1.5);
    g.restore();

    // 2) Playfield wooden deck (clipped square)
    g.save();
    roundRectPath(g, FRAME_PX, FRAME_PX, PLAY_PX, PLAY_PX, 14);
    g.clip();

    const deckGrad = g.createRadialGradient(
      HALF_CANVAS, HALF_CANVAS - 40, 40,
      HALF_CANVAS, HALF_CANVAS, PLAY_PX * 0.72
    );
    deckGrad.addColorStop(0, arena.deckLight);
    deckGrad.addColorStop(1, arena.deckDark);
    g.fillStyle = deckGrad;
    g.fillRect(FRAME_PX, FRAME_PX, PLAY_PX, PLAY_PX);

    // Subtle birch/plywood horizontal grain texture
    g.save();
    g.globalAlpha = 0.06;
    g.strokeStyle = arena.frameOuter;
    for (let i = 0; i < 120; i++) {
      const y = FRAME_PX + (i / 120) * PLAY_PX;
      g.lineWidth = 0.8 + hashNoise(i + 200) * 1.2;
      g.beginPath();
      g.moveTo(FRAME_PX, y);
      g.bezierCurveTo(
        FRAME_PX + PLAY_PX * 0.35, y + (hashNoise(i + 300) - 0.5) * 10,
        FRAME_PX + PLAY_PX * 0.7, y + (hashNoise(i + 400) - 0.5) * 10,
        FRAME_PX + PLAY_PX, y
      );
      g.stroke();
    }
    g.restore();

    // Satin powder dusting in the center
    const powderGrad = g.createRadialGradient(HALF_CANVAS, HALF_CANVAS, 12, HALF_CANVAS, HALF_CANVAS, PLAY_PX * 0.42);
    powderGrad.addColorStop(0, 'rgba(255, 252, 244, 0.28)');
    powderGrad.addColorStop(1, 'rgba(255, 252, 244, 0)');
    g.fillStyle = powderGrad;
    g.fillRect(FRAME_PX, FRAME_PX, PLAY_PX, PLAY_PX);

    // 3) Traditional Carrom Markings
    drawBoardMarkings(g, arena);

    // 4) Corner Pockets (+ Golden 2× Pocket marker)
    for (let pi = 0; pi < 4; pi++) {
      const pk = Engine.POCKETS[pi];
      const pos = wToC(pk.x, pk.z);
      const pr = Engine.POCKET_RADIUS * PX_PER_UNIT;

      // Subtle beveled pocket lip
      g.beginPath();
      g.arc(pos.x, pos.y, pr + 4, 0, Math.PI * 2);
      g.fillStyle = 'rgba(0,0,0,0.22)';
      g.fill();

      // Deep leather pocket void
      const pg = g.createRadialGradient(pos.x - 4, pos.y - 4, 4, pos.x, pos.y, pr);
      pg.addColorStop(0, '#040201');
      pg.addColorStop(0.68, arena.pocketColor);
      pg.addColorStop(1, '#3a2417');
      g.beginPath();
      g.arc(pos.x, pos.y, pr, 0, Math.PI * 2);
      g.fillStyle = pg;
      g.fill();

      if (pi === match.x2Pocket) {
        g.save();
        g.strokeStyle = arena.brassColor;
        g.lineWidth = 4;
        g.beginPath();
        g.arc(pos.x, pos.y, pr + 9, 0, Math.PI * 2);
        g.stroke();

        // Engraved 2× badge slightly inward toward board center
        const dirX = Math.sign(HALF_CANVAS - pos.x);
        const dirY = Math.sign(HALF_CANVAS - pos.y);
        const bx = pos.x + dirX * (pr + 20);
        const by = pos.y + dirY * (pr + 20);
        g.fillStyle = arena.brassColor;
        g.beginPath();
        g.arc(bx, by, 15, 0, Math.PI * 2);
        g.fill();
        g.lineWidth = 1.5;
        g.strokeStyle = '#3b240b';
        g.stroke();
        g.fillStyle = '#291708';
        g.font = 'bold 13px -apple-system, BlinkMacSystemFont, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('2×', bx, by + 0.5);
        g.restore();
      }
    }

    // 5) Soft inner shadow from raised wooden rails
    const sh = 18;
    const drawShadowStrip = (x0, y0, x1, y1, rx, ry, rw, rh) => {
      const sg = g.createLinearGradient(x0, y0, x1, y1);
      sg.addColorStop(0, 'rgba(18, 9, 4, 0.42)');
      sg.addColorStop(1, 'rgba(18, 9, 4, 0)');
      g.fillStyle = sg;
      g.fillRect(rx, ry, rw, rh);
    };
    drawShadowStrip(FRAME_PX, FRAME_PX, FRAME_PX, FRAME_PX + sh, FRAME_PX, FRAME_PX, PLAY_PX, sh);
    drawShadowStrip(FRAME_PX, FRAME_PX + PLAY_PX, FRAME_PX, FRAME_PX + PLAY_PX - sh, FRAME_PX, FRAME_PX + PLAY_PX - sh, PLAY_PX, sh);
    drawShadowStrip(FRAME_PX, FRAME_PX, FRAME_PX + sh, FRAME_PX, FRAME_PX, FRAME_PX, sh, PLAY_PX);
    drawShadowStrip(FRAME_PX + PLAY_PX, FRAME_PX, FRAME_PX + PLAY_PX - sh, FRAME_PX, FRAME_PX + PLAY_PX - sh, FRAME_PX, sh, PLAY_PX);

    // Subtle crisp inner rail lip
    g.strokeStyle = 'rgba(30, 15, 8, 0.55)';
    g.lineWidth = 2.5;
    roundRectPath(g, FRAME_PX + 1, FRAME_PX + 1, PLAY_PX - 2, PLAY_PX - 2, 13);
    g.stroke();

    g.restore();

    return boardCache;
  }

  function drawBoardMarkings(g, arena) {
    g.save();
    g.translate(HALF_CANVAS, HALF_CANVAS);

    // Subtle outer border hairline
    const outerHalf = PLAY_PX * 0.46;
    g.strokeStyle = arena.lineColor;
    g.globalAlpha = 0.25;
    g.lineWidth = 1.5;
    g.strokeRect(-outerHalf, -outerHalf, outerHalf * 2, outerHalf * 2);
    g.globalAlpha = 1;

    // 4 Diagonal foul arrows pointing to corner pockets
    for (let i = 0; i < 4; i++) {
      g.save();
      g.rotate(i * Math.PI * 0.5 + Math.PI * 0.25);
      const startX = 1.65 * PX_PER_UNIT;
      const endX = 3.72 * PX_PER_UNIT;
      g.strokeStyle = arena.lineColor;
      g.lineWidth = 2.2;
      g.beginPath();
      g.moveTo(startX, 0);
      g.lineTo(endX, 0);
      g.stroke();

      // Arrowhead
      g.fillStyle = arena.lineColor;
      g.beginPath();
      g.moveTo(endX + 12, 0);
      g.lineTo(endX - 5, -7);
      g.lineTo(endX - 1, 0);
      g.lineTo(endX - 5, 7);
      g.closePath();
      g.fill();

      // Decorative crescent arc near arrow tail
      g.beginPath();
      g.arc(startX + 14, 0, 26, Math.PI * 0.65, Math.PI * 1.35);
      g.strokeStyle = arena.accentColor;
      g.lineWidth = 2.2;
      g.stroke();

      g.fillStyle = arena.accentColor;
      g.beginPath();
      g.arc(startX + 14 + Math.cos(Math.PI * 0.65) * 26, Math.sin(Math.PI * 0.65) * 26, 3.5, 0, Math.PI * 2);
      g.arc(startX + 14 + Math.cos(Math.PI * 1.35) * 26, Math.sin(Math.PI * 1.35) * 26, 3.5, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    // 4 Baseline tracks with vermilion corner circles
    const blDist = Engine.BASELINE_Z * PX_PER_UNIT;
    const blHalfLen = Engine.BASELINE_X_LIMIT * PX_PER_UNIT;
    const trackGap = 0.44 * PX_PER_UNIT;

    for (let i = 0; i < 4; i++) {
      g.save();
      g.rotate(i * Math.PI * 0.5);

      const yOut = blDist + trackGap * 0.5;
      const yIn = blDist - trackGap * 0.5;

      // Double baseline rules
      g.strokeStyle = arena.lineColor;
      g.lineWidth = 2.4;
      g.beginPath();
      g.moveTo(-blHalfLen, yOut);
      g.lineTo(blHalfLen, yOut);
      g.stroke();

      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(-blHalfLen, yIn);
      g.lineTo(blHalfLen, yIn);
      g.stroke();

      // End circles (filled crimson with fine dark rim)
      const endR = trackGap * 0.5;
      for (const sx of [-blHalfLen, blHalfLen]) {
        g.beginPath();
        g.arc(sx, blDist, endR, 0, Math.PI * 2);
        g.fillStyle = arena.accentColor;
        g.fill();
        g.lineWidth = 2.2;
        g.strokeStyle = arena.lineColor;
        g.stroke();

        // Inner gold dot
        g.beginPath();
        g.arc(sx, blDist, endR * 0.36, 0, Math.PI * 2);
        g.fillStyle = arena.brassColor;
        g.fill();
      }
      g.restore();
    }

    // Traditional Center 8-Petal Compass Rose
    const roseOuter = 1.06 * PX_PER_UNIT;
    const roseMid = 0.72 * PX_PER_UNIT;
    const roseInner = 0.28 * PX_PER_UNIT;

    // Outer thin circle
    g.strokeStyle = arena.lineColor;
    g.lineWidth = 2.4;
    g.beginPath();
    g.arc(0, 0, roseOuter, 0, Math.PI * 2);
    g.stroke();

    // Subtle concentric ring
    g.strokeStyle = arena.starColor;
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(0, 0, roseOuter - 7, 0, Math.PI * 2);
    g.stroke();

    // 8 Alternating compass petals
    for (let i = 0; i < 8; i++) {
      g.save();
      g.rotate((i * Math.PI) / 4);
      g.beginPath();
      g.moveTo(0, -roseOuter + 10);
      g.quadraticCurveTo(16, -roseMid * 0.55, 0, 0);
      g.quadraticCurveTo(-16, -roseMid * 0.55, 0, -roseOuter + 10);
      g.closePath();
      g.fillStyle = i % 2 === 0 ? arena.starColor : arena.lineColor;
      g.globalAlpha = i % 2 === 0 ? 0.65 : 0.38;
      g.fill();
      g.globalAlpha = 1;
      g.lineWidth = 1;
      g.strokeStyle = arena.lineColor;
      g.stroke();
      g.restore();
    }

    // Inner Queen red medallion ring
    g.beginPath();
    g.arc(0, 0, roseInner, 0, Math.PI * 2);
    g.fillStyle = arena.accentColor;
    g.globalAlpha = 0.85;
    g.fill();
    g.globalAlpha = 1;
    g.lineWidth = 2;
    g.strokeStyle = arena.lineColor;
    g.stroke();

    g.beginPath();
    g.arc(0, 0, roseInner * 0.48, 0, Math.PI * 2);
    g.fillStyle = arena.brassColor;
    g.fill();

    g.restore();
  }

  function roundRectPath(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y);
    g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r);
    g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r);
    g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
  }

  // ---------- Piece Rendering ----------
  function drawCoin(p, px, py, pr, scale) {
    const r = pr * (scale || 1);
    if (r <= 1) return;

    ctx.save();
    // Cast shadow onto wood deck
    ctx.beginPath();
    ctx.arc(px + 2.5 * (scale || 1), py + 3.5 * (scale || 1), r * 1.02, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(18, 10, 5, 0.34)';
    ctx.fill();

    // Base turned disc
    const grad = ctx.createRadialGradient(px - r * 0.3, py - r * 0.32, r * 0.08, px, py, r);
    if (p.kind === 'white') {
      grad.addColorStop(0, '#fffdf7');
      grad.addColorStop(0.62, '#ead8b8');
      grad.addColorStop(0.92, '#c5a67a');
      grad.addColorStop(1, '#8c6d45');
    } else if (p.kind === 'black') {
      grad.addColorStop(0, '#5a4e46');
      grad.addColorStop(0.45, '#2b221c');
      grad.addColorStop(0.88, '#17110d');
      grad.addColorStop(1, '#090604');
    } else {
      // Queen crimson
      grad.addColorStop(0, '#ef5f50');
      grad.addColorStop(0.55, '#b6261e');
      grad.addColorStop(0.92, '#73130f');
      grad.addColorStop(1, '#420a08');
    }

    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Concentric lathe grooves
    ctx.strokeStyle = p.kind === 'white'
      ? 'rgba(130, 96, 52, 0.42)'
      : (p.kind === 'black' ? 'rgba(218, 186, 128, 0.25)' : 'rgba(246, 208, 120, 0.65)');
    ctx.lineWidth = Math.max(1, r * 0.075);
    ctx.beginPath();
    ctx.arc(px, py, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = Math.max(0.8, r * 0.055);
    ctx.beginPath();
    ctx.arc(px, py, r * 0.42, 0, Math.PI * 2);
    ctx.stroke();

    if (p.kind === 'queen') {
      // Golden engraved crown glyph on Queen
      ctx.fillStyle = '#f5d27b';
      ctx.beginPath();
      const s = r * 0.36;
      ctx.moveTo(px - s, py + s * 0.55);
      ctx.lineTo(px - s * 1.15, py - s * 0.45);
      ctx.lineTo(px - s * 0.4, py + s * 0.05);
      ctx.lineTo(px, py - s * 0.78);
      ctx.lineTo(px + s * 0.4, py + s * 0.05);
      ctx.lineTo(px + s * 1.15, py - s * 0.45);
      ctx.lineTo(px + s, py + s * 0.55);
      ctx.closePath();
      ctx.fill();
    }

    // Gloss highlight arc
    ctx.beginPath();
    ctx.arc(px - r * 0.12, py - r * 0.12, r * 0.84, Math.PI * 1.08, Math.PI * 1.72);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineWidth = Math.max(1, r * 0.08);
    ctx.stroke();

    ctx.restore();
  }

  function drawStriker(p, px, py, pr, scale) {
    const r = pr * (scale || 1);
    if (r <= 1) return;
    const ownerIdx = match.turn === 0 || match.turn === 1 ? match.turn : 0;
    const ownerSkinId = (players[ownerIdx] && players[ownerIdx].strikerSkin) || prefs.strikerSkin;
    const skin = Engine.getStrikerSkin(ownerSkinId);

    ctx.save();
    // Subtle ready-to-shoot halo when aiming
    if (match.phase === 'aim' && canLocalControl() && !draggingAim) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.005);
      ctx.beginPath();
      ctx.arc(px, py, r + 5 + pulse * 4, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(217, 177, 95, ${0.38 + pulse * 0.35})`;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    // Cast shadow
    ctx.beginPath();
    ctx.arc(px + 3 * (scale || 1), py + 4 * (scale || 1), r * 1.03, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 8, 4, 0.38)';
    ctx.fill();

    // Main acrylic/ivory body
    const grad = ctx.createRadialGradient(px - r * 0.32, py - r * 0.32, r * 0.08, px, py, r);
    grad.addColorStop(0, skin.shine);
    grad.addColorStop(0.68, skin.body);
    grad.addColorStop(1, skin.rim);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Inlaid outer brass/colored rim
    ctx.lineWidth = Math.max(2, r * 0.14);
    ctx.strokeStyle = skin.rim;
    ctx.beginPath();
    ctx.arc(px, py, r * 0.86, 0, Math.PI * 2);
    ctx.stroke();

    // Inner ring
    ctx.lineWidth = Math.max(1.2, r * 0.06);
    ctx.strokeStyle = skin.ring;
    ctx.beginPath();
    ctx.arc(px, py, r * 0.58, 0, Math.PI * 2);
    ctx.stroke();

    // 8-point filigree star glyph
    ctx.fillStyle = skin.glyph;
    ctx.beginPath();
    const spikes = 8;
    for (let i = 0; i < spikes * 2; i++) {
      const ang = (i * Math.PI) / spikes;
      const rad = i % 2 === 0 ? r * 0.48 : r * 0.21;
      const sx = px + Math.cos(ang) * rad;
      const sy = py + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fill();

    // Center jewel dot
    ctx.beginPath();
    ctx.arc(px, py, r * 0.12, 0, Math.PI * 2);
    ctx.fillStyle = skin.shine;
    ctx.fill();

    ctx.restore();
  }

  function drawAimOverlay(sx, sz, dx, dz, power, isRemote) {
    if (!match.striker || power < 0.03) return;
    const sPos = wToC(sx, sz);
    const sr = match.striker.r * PX_PER_UNIT;
    const preview = Engine.computeAimPreview(match, sx, sz, dx, dz);

    ctx.save();
    // Slingshot pull-back elastic ring behind striker
    const pullDist = (0.35 + power * 1.45) * PX_PER_UNIT;
    const dirC = wToC(sx + dx, sz + dz);
    const nx = dirC.x - sPos.x;
    const ny = dirC.y - sPos.y;
    const nlen = Math.hypot(nx, ny) || 1;
    const ux = nx / nlen;
    const uy = ny / nlen;

    const ringColor = power > 0.78 ? '#e35e4b' : (power > 0.45 ? '#e9bd5f' : '#58b882');

    // Dynamic power circle around striker
    ctx.beginPath();
    ctx.arc(sPos.x, sPos.y, sr + 8 + power * 28, 0, Math.PI * 2);
    ctx.strokeStyle = isRemote ? 'rgba(217, 177, 95, 0.4)' : ringColor;
    ctx.lineWidth = isRemote ? 2 : 3;
    ctx.globalAlpha = 0.72;
    ctx.stroke();

    // Pull handle line (behind striker)
    const backX = sPos.x - ux * pullDist;
    const backY = sPos.y - uy * pullDist;
    ctx.beginPath();
    ctx.moveTo(sPos.x, sPos.y);
    ctx.lineTo(backX, backY);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(backX, backY, 9, 0, Math.PI * 2);
    ctx.fillStyle = ringColor;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff5dc';
    ctx.stroke();

    // Forward dotted trajectory line to first hit
    if (preview) {
      const hPos = wToC(preview.hitX, preview.hitZ);
      ctx.setLineDash([7, 8]);
      ctx.lineWidth = isRemote ? 2 : 2.8;
      ctx.strokeStyle = isRemote ? 'rgba(255, 232, 180, 0.55)' : 'rgba(42, 24, 12, 0.78)';
      ctx.beginPath();
      ctx.moveTo(sPos.x, sPos.y);
      ctx.lineTo(hPos.x, hPos.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Ghost striker ring at contact
      ctx.beginPath();
      ctx.arc(hPos.x, hPos.y, sr, 0, Math.PI * 2);
      ctx.strokeStyle = isRemote ? 'rgba(255, 232, 180, 0.5)' : ringColor;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Coin deflection guide arrow
      if (preview.hitKind === 'piece' && preview.targetX !== null) {
        const tPos = wToC(preview.targetX, preview.targetZ);
        const defEnd = wToC(
          preview.targetX + preview.deflectDx * (1.2 + power * 1.4),
          preview.targetZ + preview.deflectDz * (1.2 + power * 1.4)
        );
        ctx.beginPath();
        ctx.moveTo(tPos.x, tPos.y);
        ctx.lineTo(defEnd.x, defEnd.y);
        ctx.strokeStyle = '#b83227';
        ctx.lineWidth = 2.6;
        ctx.stroke();

        // Arrowhead
        const ang = Math.atan2(defEnd.y - tPos.y, defEnd.x - tPos.x);
        ctx.fillStyle = '#b83227';
        ctx.beginPath();
        ctx.moveTo(defEnd.x, defEnd.y);
        ctx.lineTo(defEnd.x - Math.cos(ang - 0.45) * 11, defEnd.y - Math.sin(ang - 0.45) * 11);
        ctx.lineTo(defEnd.x - Math.cos(ang + 0.45) * 11, defEnd.y - Math.sin(ang + 0.45) * 11);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Power % readout near pull handle
    if (!isRemote) {
      ctx.globalAlpha = 1;
      ctx.font = 'bold 15px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = `${Math.round(power * 100)}%`;
      const lx = backX;
      const ly = backY + (uy > 0 ? -24 : 24);
      ctx.fillStyle = 'rgba(22, 14, 9, 0.85)';
      roundRectPath(ctx, lx - 24, ly - 11, 48, 22, 11);
      ctx.fill();
      ctx.fillStyle = '#f5dc99';
      ctx.fillText(label, lx, ly + 0.5);
    }

    ctx.restore();
  }

  function spawnDust(wx, wz, count, color) {
    const pos = wToC(wx, wz);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 28 + Math.random() * 75;
      particles.push({
        x: pos.x,
        y: pos.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.6,
        r: 2 + Math.random() * 3.5,
        color: color || 'rgba(255, 248, 232, 0.85)'
      });
    }
  }

  function spawnFloatText(wx, wz, text, color) {
    const pos = wToC(wx, wz);
    floatTexts.push({
      x: pos.x,
      y: pos.y,
      text,
      color: color || '#f4d382',
      life: 1.25,
      maxLife: 1.25
    });
  }

  function triggerFXFromStep(hits, pockets) {
    if (hits && hits.length) {
      let maxImp = 0;
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i];
        if (h.impulse > maxImp) maxImp = h.impulse;
        if (h.type === 'piece') {
          AudioFX.playClack(h.impulse);
          if (h.impulse > 5.5) {
            spawnDust(h.x, h.z, 4, 'rgba(255, 246, 224, 0.72)');
            haptic(12);
          }
        } else {
          AudioFX.playWall(h.impulse);
        }
      }
      if (maxImp > 12) {
        shakeTime = 0.14;
        shakeMag = Math.min(7, maxImp * 0.3);
        haptic(26);
      }
    }

    if (pockets && pockets.length) {
      for (let i = 0; i < pockets.length; i++) {
        const pk = pockets[i];
        const isQ = pk.kind === 'queen';
        const isFoul = pk.kind === 'striker';
        AudioFX.playPocket(isQ, pk.x2, isFoul);
        haptic(isFoul ? 55 : (isQ ? 45 : 30));
        dropAnims.push({
          kind: pk.kind,
          x: pk.x,
          z: pk.z,
          life: 0.32,
          maxLife: 0.32
        });
        spawnDust(pk.x, pk.z, isQ ? 14 : 8, isQ ? 'rgba(246, 206, 108, 0.9)' : 'rgba(242, 228, 198, 0.8)');
        if (isFoul) {
          spawnFloatText(pk.x, pk.z, 'FOUL -20', '#f07161');
        } else if (isQ) {
          spawnFloatText(pk.x, pk.z, pk.x2 ? 'QUEEN 2×!' : 'QUEEN!', '#f6cf78');
        } else {
          const pts = pk.kind === 'white' ? 20 : (match.ruleMode === 'freestyle' ? 10 : 20);
          const total = pk.x2 ? pts * 2 : pts;
          spawnFloatText(pk.x, pk.z, pk.x2 ? `2× +${total}` : `+${total}`, pk.x2 ? '#ffe082' : '#f7f0e2');
        }
      }
    }
  }

  // ---------- Main Render Loop ----------
  function renderFrame(dt) {
    // Advance particles & FX
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.92;
      pt.vy *= 0.92;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(i, 1);
    }
    for (let i = dropAnims.length - 1; i >= 0; i--) {
      dropAnims[i].life -= dt;
      if (dropAnims[i].life <= 0) dropAnims.splice(i, 1);
    }
    for (let i = floatTexts.length - 1; i >= 0; i--) {
      floatTexts[i].y -= 34 * dt;
      floatTexts[i].life -= dt;
      if (floatTexts[i].life <= 0) floatTexts.splice(i, 1);
    }

    // Local physics simulation for AI, Pass-and-Play & Trick-Shot Challenges
    if ((mode === 'ai' || mode === 'local' || mode === 'challenge') && match.phase === 'simulating') {
      accumulator += Math.min(dt, 0.05);
      while (accumulator >= Engine.FIXED_DT && match.phase === 'simulating') {
        accumulator -= Engine.FIXED_DT;
        const r = match.step(Engine.FIXED_DT);
        triggerFXFromStep(r.hits, r.pockets);
        if (r.settled) {
          handleTurnSettled(r.summary);
          break;
        }
      }
    } else {
      accumulator = 0;
    }

    // AI slide telegraph animation
    if (aiSlideAnim) {
      aiSlideAnim.elapsed += dt;
      const t = Math.min(1, aiSlideAnim.elapsed / aiSlideAnim.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      match.striker.x = aiSlideAnim.startX + (aiSlideAnim.targetX - aiSlideAnim.startX) * ease;
      if (t >= 1) {
        const shot = aiSlideAnim.shot;
        aiSlideAnim = null;
        remoteAim = null;
        if (match.phase === 'aim' && match.turn === 1) {
          const res = match.strike(1, shot.dx, shot.dz, shot.power, shot.sx);
          if (res.ok) AudioFX.playClack(shot.power * 16);
        }
      } else if (t > 0.45) {
        remoteAim = {
          seat: 1,
          dx: aiSlideAnim.shot.dx,
          dz: aiSlideAnim.shot.dz,
          power: aiSlideAnim.shot.power * Math.min(1, (t - 0.45) / 0.45),
          aiming: true
        };
      }
    }

    // Screen shake transform
    ctx.save();
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    if (shakeTime > 0) {
      shakeTime = Math.max(0, shakeTime - dt);
      const mag = shakeMag * (shakeTime / 0.14);
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }

    // Draw cached wooden board
    ctx.drawImage(ensureBoardCache(), 0, 0);

    // Pocket drop shrink animations
    for (let i = 0; i < dropAnims.length; i++) {
      const da = dropAnims[i];
      const frac = Math.max(0, da.life / da.maxLife);
      const pos = wToC(da.x, da.z);
      const rad = (da.kind === 'striker' ? Engine.STRIKER_RADIUS : Engine.COIN_RADIUS) * PX_PER_UNIT;
      ctx.save();
      ctx.globalAlpha = frac;
      drawCoin({ kind: da.kind === 'striker' ? 'white' : da.kind }, pos.x, pos.y, rad, 0.3 + frac * 0.7);
      ctx.restore();
    }

    // Draw active coins
    for (let i = 0; i < match.pieces.length; i++) {
      const p = match.pieces[i];
      if (p.state !== 'active' || p.kind === 'striker') continue;
      const pos = wToC(p.x, p.z);
      drawCoin(p, pos.x, pos.y, p.r * PX_PER_UNIT, 1);
    }

    // Highlight pending Queen indicator ring near center
    if (match.queenState === 'pending_cover') {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.006);
      ctx.save();
      ctx.beginPath();
      ctx.arc(HALF_CANVAS, HALF_CANVAS, 34 + pulse * 10, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(224, 92, 76, ${0.4 + pulse * 0.4})`;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    // Aim trajectory guides (behind striker top highlight)
    if (draggingAim && canLocalControl() && match.striker && match.striker.state === 'active') {
      drawAimOverlay(match.striker.x, match.striker.z, aimDx, aimDz, aimPower, false);
    } else if (remoteAim && remoteAim.aiming && match.phase === 'aim' && match.striker && match.striker.state === 'active') {
      drawAimOverlay(match.striker.x, match.striker.z, remoteAim.dx, remoteAim.dz, remoteAim.power, true);
    }

    // Draw striker
    if (match.striker && match.striker.state === 'active') {
      const sPos = wToC(match.striker.x, match.striker.z);
      drawStriker(match.striker, sPos.x, sPos.y, match.striker.r * PX_PER_UNIT, 1);
    }

    // Chalk dust particles
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating score popups
    for (let i = 0; i < floatTexts.length; i++) {
      const ft = floatTexts[i];
      ctx.save();
      ctx.globalAlpha = Math.min(1, ft.life / (ft.maxLife * 0.45));
      ctx.font = 'bold 22px Palatino Linotype, Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(20, 11, 6, 0.85)';
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }

    ctx.restore();
  }

  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    renderFrame(dt);
    requestAnimationFrame(loop);
  }

  // ---------- Pointer Input (Mouse & Touch Slingshot Aiming) ----------
  function onPointerDown(ev) {
    AudioFX.unlock();
    if (!canLocalControl() || !match.striker || match.striker.state !== 'active') return;
    const cp = pointerToCanvas(ev);
    const sPos = wToC(match.striker.x, match.striker.z);
    const dist = Math.hypot(cp.x - sPos.x, cp.y - sPos.y);
    // Allow starting aim pull near the striker (generous hit target for touch)
    if (dist <= 95) {
      draggingAim = true;
      pointerId = ev.pointerId;
      aimPower = 0;
      canvas.setPointerCapture(ev.pointerId);
      updateAimFromPointer(cp);
      ev.preventDefault();
    }
  }

  function updateAimFromPointer(cp) {
    const wp = cToW(cp.x, cp.y);
    const pullX = match.striker.x - wp.x;
    const pullZ = match.striker.z - wp.z;
    const pullLen = Math.hypot(pullX, pullZ);
    if (pullLen < 0.16) {
      aimPower = 0;
      return;
    }
    aimDx = pullX / pullLen;
    aimDz = pullZ / pullLen;
    aimPower = Math.max(0.08, Math.min(1, pullLen / 2.25));

    if (mode === 'online' && wsOpen) {
      const now = performance.now();
      if (now - lastAimSend > 60) {
        lastAimSend = now;
        wsSend({ type: 'AIM', dx: aimDx, dz: aimDz, power: aimPower, aiming: true });
      }
    }
  }

  function onPointerMove(ev) {
    if (!draggingAim || ev.pointerId !== pointerId) return;
    const cp = pointerToCanvas(ev);
    updateAimFromPointer(cp);
    ev.preventDefault();
  }

  function onPointerUp(ev) {
    if (!draggingAim || ev.pointerId !== pointerId) return;
    draggingAim = false;
    try { canvas.releasePointerCapture(ev.pointerId); } catch (_) {}

    if (aimPower >= 0.08 && canLocalControl()) {
      fireStrike(aimDx, aimDz, aimPower);
    } else if (mode === 'online' && wsOpen) {
      wsSend({ type: 'AIM', dx: 0, dz: 0, power: 0, aiming: false });
    }
    aimPower = 0;
  }

  function fireStrike(dx, dz, power) {
    const sx = match.striker.x;
    if (mode === 'online') {
      wsSend({ type: 'AIM', dx: 0, dz: 0, power: 0, aiming: false });
      wsSend({ type: 'STRIKE', sx, dx, dz, power });
      return;
    }
    const res = match.strike(match.turn, dx, dz, power, sx);
    if (res.ok) {
      AudioFX.playClack(power * 16);
      updateHUD();
    } else {
      showToast(res.error || 'Cannot shoot right now');
    }
  }

  strikerSlider.addEventListener('input', () => {
    AudioFX.unlock();
    if (!canLocalControl()) return;
    const raw = parseFloat(strikerSlider.value);
    const x = flipView ? -raw : raw;
    match.setStrikerX(match.turn, x);
    AudioFX.playSlideTick();
    if (mode === 'online' && wsOpen) {
      const now = performance.now();
      if (now - lastSlideSend > 40) {
        lastSlideSend = now;
        wsSend({ type: 'SLIDE', x: match.striker.x });
      }
    }
  });

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  // ---------- Turn Resolution & AI ----------
  function handleTurnSettled(summary) {
    if (summary) {
      if (summary.outcome === 'challenge_won') {
        const stars = match.challengeStars || 1;
        const prev = Number(progress.challengeStars[activeChallengeId]) || 0;
        if (stars > prev) {
          progress.challengeStars[activeChallengeId] = stars;
          saveProgress();
        }
        buildChallengePicker();
        showToast(`Challenge Complete! ${'★'.repeat(stars)}`);
      } else if (summary.outcome === 'challenge_failed') {
        showToast('Out of shots — tap Retry to try again!');
      } else if (summary.outcome === 'queen_covered') {
        AudioFX.playQueenCover();
        showToast('Queen Covered! +50 Bonus');
      } else if (summary.outcome === 'queen_pending') {
        showToast('Pocket a coin next to cover the Queen!');
      } else if (summary.outcome === 'queen_returned') {
        showToast('Queen returned to center');
      } else if (summary.outcome === 'foul') {
        showToast('Striker Foul! −20 pts & coin returned');
      } else if (summary.outcome === 'scored') {
        showToast(summary.keepTurn ? 'Nice shot! Shoot again' : 'Turn complete');
      }
    }
    updateHUD();

    if (match.phase === 'gameover') {
      if (mode === 'ai' && match.winner === 0) {
        progress.matchesWon = (progress.matchesWon || 0) + 1;
        if (tournamentActive && tournamentRound === Engine.TOURNAMENT_ROUNDS.length) {
          progress.cupsWon = (progress.cupsWon || 0) + 1;
        }
        saveProgress();
      }
      showVictoryModal(match.winner);
      return;
    }

    if (mode === 'ai' && match.turn === 1) {
      scheduleAITurn();
    }
  }

  function scheduleAITurn() {
    if (aiTimer) clearTimeout(aiTimer);
    aiTimer = setTimeout(() => {
      aiTimer = null;
      if (mode !== 'ai' || match.phase !== 'aim' || match.turn !== 1) return;
      const shot = Engine.computeAIShot(match, 1, prefs.aiDiff);
      aiSlideAnim = {
        startX: match.striker.x,
        targetX: shot.sx,
        elapsed: 0,
        duration: 0.95,
        shot
      };
    }, 650);
  }

  // ---------- HUD & Modals ----------
  function showToast(text) {
    const el = $('boardToast');
    el.textContent = text;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function showEmojiBubble(emoji, seat) {
    const b = document.createElement('div');
    b.className = 'emoji-bubble';
    b.textContent = emoji;
    const isTop = (seat === 1 && !flipView) || (seat === 0 && flipView);
    b.style.left = isTop ? '72%' : '28%';
    b.style.top = isTop ? '18%' : '76%';
    boardWrap.appendChild(b);
    setTimeout(() => b.remove(), 1700);
  }

  function addChatLine(name, text, isSys) {
    const log = $('chatLog');
    const div = document.createElement('div');
    div.className = isSys ? 'chat-entry sys' : 'chat-entry';
    if (isSys) {
      div.textContent = text;
    } else {
      const strong = document.createElement('strong');
      strong.textContent = `${name}:`;
      div.appendChild(strong);
      div.appendChild(document.createTextNode(' ' + text));
    }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function renderTournamentBar() {
    const bar = $('tournamentBar');
    if (!bar) return;
    bar.classList.toggle('hidden', !tournamentActive);
    if (!tournamentActive) return;
    bar.innerHTML = '';
    Engine.TOURNAMENT_ROUNDS.forEach((r) => {
      const step = document.createElement('div');
      const isDone = r.round < tournamentRound || (r.round === tournamentRound && match.phase === 'gameover' && match.winner === 0);
      const isActive = r.round === tournamentRound && !isDone;
      step.className = 'bracket-step' + (isDone ? ' done' : (isActive ? ' active' : ''));
      const strong = document.createElement('strong');
      strong.textContent = `${r.round}. ${r.title}`;
      const sub = document.createElement('span');
      sub.textContent = Engine.getArena(r.arenaId).name.split(' ')[0];
      step.appendChild(strong);
      step.appendChild(sub);
      bar.appendChild(step);
    });
  }

  function renderChallengeBar() {
    const bar = $('challengeBar');
    if (!bar) return;
    const active = mode === 'challenge' && match.challenge;
    bar.classList.toggle('hidden', !active);
    if (!active) return;
    $('challengeBarTitle').textContent = match.challenge.name;
    $('challengeBarDesc').textContent = match.challenge.description;
    $('challengeShotsText').textContent = `Shot ${match.shotCount} / Par ${match.challenge.par} (Max ${match.challenge.maxShots})`;
  }

  function updateHUD() {
    const arena = Engine.getArena(match.arenaId);
    const ruleLabel = mode === 'challenge'
      ? 'Trick Shot'
      : (match.ruleMode === 'freestyle' ? 'Freestyle' : (match.ruleMode === 'disc' ? 'Disc Pool' : 'Classic'));

    $('arenaSubLabel').textContent = `${arena.name} · ${tournamentActive ? 'Royal Cup' : ruleLabel}`;
    $('hudModeLabel').textContent = mode === 'challenge'
      ? 'TRICK SHOT'
      : (tournamentActive ? `CUP R${tournamentRound}` : (match.ruleMode === 'freestyle' ? 'FREESTYLE 120' : ruleLabel.toUpperCase()));

    const qs = $('hudQueenStatus');
    qs.className = 'queen-status';
    if (mode === 'challenge' && match.challenge) {
      const remW = match.pieces.filter((p) => p.kind === 'white' && p.state === 'active').length;
      const remQ = match.queen && match.queen.state === 'active' ? 1 : 0;
      qs.textContent = `${remW + remQ} target${remW + remQ === 1 ? '' : 's'} left`;
    } else if (match.ruleMode === 'disc') {
      qs.textContent = 'No Queen';
    } else if (match.queenState === 'pending_cover') {
      qs.textContent = `Cover Queen (P${match.queenOwner + 1})`;
      qs.classList.add('pending');
    } else if (match.queenState === 'covered') {
      qs.textContent = `Queen: ${players[match.queenOwner] ? players[match.queenOwner].name : 'P' + (match.queenOwner + 1)}`;
      qs.classList.add('covered');
    } else {
      qs.textContent = 'Queen on Board';
    }

    $('nameP0').textContent = players[0] ? players[0].name : 'Player 1';
    $('nameP1').textContent = players[1] ? players[1].name : 'Waiting…';
    $('avatarP0').textContent = ((players[0] && players[0].name) || 'W').slice(0, 1).toUpperCase();
    $('avatarP1').textContent = ((players[1] && players[1].name) || 'B').slice(0, 1).toUpperCase();

    $('scoreP0').textContent = String(match.points[0]);
    $('scoreP1').textContent = String(match.points[1]);

    if (mode === 'challenge' && match.challenge) {
      const remW = match.pieces.filter((p) => p.kind === 'white' && p.state === 'active').length;
      const remQ = match.queen && match.queen.state === 'active' ? 1 : 0;
      const cleared = Math.max(0, match.challenge.targetTotal - (remW + remQ));
      $('roleP0').textContent = 'Targets';
      $('roleP1').textContent = 'Par Shots';
      $('coinsP0').textContent = `${cleared} / ${match.challenge.targetTotal}`;
      $('coinsP1').textContent = `Par ${match.challenge.par}`;
    } else if (match.ruleMode === 'freestyle') {
      $('roleP0').textContent = 'Target: 120 pts';
      $('roleP1').textContent = 'Target: 120 pts';
      $('coinsP0').textContent = `${match.coinsPotted[0]} potted`;
      $('coinsP1').textContent = `${match.coinsPotted[1]} potted`;
    } else {
      $('roleP0').textContent = 'White Coins';
      $('roleP1').textContent = 'Black Coins';
      $('coinsP0').textContent = `${match.coinsPotted[0]} / 9`;
      $('coinsP1').textContent = `${match.coinsPotted[1]} / 9`;
    }

    $('cardP0').classList.toggle('active', match.phase !== 'gameover' && match.turn === 0);
    $('cardP1').classList.toggle('active', match.phase !== 'gameover' && match.turn === 1);

    $('shotCountBadge').textContent = `Shot ${match.shotCount}`;
    const playLabel = mode === 'challenge'
      ? 'Trick-Shot Puzzle'
      : (tournamentActive
        ? `Royal Cup · R${tournamentRound}/3`
        : (mode === 'ai'
          ? `vs AI (${prefs.aiDiff.charAt(0).toUpperCase() + prefs.aiDiff.slice(1)})`
          : (mode === 'local' ? 'Pass & Play (2P)' : (mode === 'spectator' ? 'Spectating' : 'Online Live'))));
    $('metaPlayMode').textContent = playLabel;
    $('metaArena').textContent = arena.name;
    $('metaX2').textContent = match.x2Pocket >= 0 ? `Corner ${match.x2Pocket + 1}` : 'Off';
    $('metaWatchers').textContent = String(watchCount);
    const maxStars = (Engine.TRICK_SHOTS || []).length * 3;
    const totalStars = getTotalChallengeStars();
    if ($('metaProgress')) $('metaProgress').textContent = `${progress.cupsWon} 🏆 · ${totalStars}/${maxStars} ★`;
    if ($('totalStarsLabel')) $('totalStarsLabel').textContent = `${totalStars} / ${maxStars} ★`;

    const isNetMatch = (mode === 'online' || mode === 'spectator') && roomCode;
    $('roomCodeContainer').classList.toggle('hidden', !isNetMatch);
    $('roomCodeText').textContent = roomCode || '—';
    $('metaRttRow').classList.toggle('hidden', !wsOpen || rttMs === null);
    if (rttMs !== null) $('metaRtt').textContent = `${rttMs} ms`;

    // Slider & hint
    const canShoot = canLocalControl();
    strikerSlider.disabled = !canShoot;
    if (match.striker) {
      strikerSlider.value = String(flipView ? -match.striker.x : match.striker.x);
    }

    if (match.phase === 'gameover') {
      $('turnHint').textContent = mode === 'challenge' ? 'Challenge finished' : 'Match finished';
    } else if (match.phase === 'simulating') {
      $('turnHint').textContent = 'Coins in motion…';
    } else if (mode === 'spectator') {
      $('turnHint').textContent = `Watching P${match.turn + 1}'s turn`;
    } else if (canShoot) {
      $('turnHint').textContent = mode === 'challenge' ? `Shot ${match.shotCount + 1} of ${match.challenge.maxShots} — aim!` : 'Drag striker back to shoot';
    } else {
      $('turnHint').textContent = mode === 'ai' ? 'AI is lining up shot…' : 'Opponent’s turn…';
    }

    $('btnLeaveOrForfeit').textContent = mode === 'online' ? 'Forfeit' : 'Lobby';
    $('btnQuickRestart').disabled = mode === 'online' || mode === 'spectator';

    renderTournamentBar();
    renderChallengeBar();
  }

  function showVictoryModal(winner) {
    AudioFX.playWin();
    haptic(80);
    const starsEl = $('victoryStars');
    const crestEl = $('victoryCrest');
    starsEl.classList.add('hidden');
    crestEl.textContent = '👑';

    if (mode === 'challenge' && match.challenge) {
      const won = winner === 0;
      const stars = match.challengeStars || 0;
      crestEl.textContent = won ? '🎯' : '💪';
      $('victoryTitle').textContent = won ? `${match.challenge.name} Cleared!` : 'Out of Shots';
      if (won) {
        starsEl.textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
        starsEl.classList.remove('hidden');
      }
      $('victorySub').textContent = won
        ? `Solved in ${match.shotCount} shot${match.shotCount === 1 ? '' : 's'} (Par ${match.challenge.par}).`
        : `Cleared targets within ${match.challenge.maxShots} shots to pass.`;
      $('vicName0').textContent = 'Shots Used';
      $('vicName1').textContent = 'Par Goal';
      $('vicScore0').textContent = String(match.shotCount);
      $('vicScore1').textContent = String(match.challenge.par);
      const idx = Engine.TRICK_SHOTS.findIndex((c) => c.id === activeChallengeId);
      const hasNext = won && idx >= 0 && idx < Engine.TRICK_SHOTS.length - 1;
      $('btnRematch').textContent = hasNext ? 'Next Challenge →' : 'Retry Challenge';
      $('btnRematch').dataset.action = hasNext ? 'next-challenge' : 'retry-challenge';
    } else if (tournamentActive) {
      const rInfo = Engine.TOURNAMENT_ROUNDS[tournamentRound - 1];
      const won = winner === 0;
      if (won && tournamentRound < Engine.TOURNAMENT_ROUNDS.length) {
        const nextInfo = Engine.TOURNAMENT_ROUNDS[tournamentRound];
        crestEl.textContent = '🏅';
        $('victoryTitle').textContent = `${rInfo.title} Won!`;
        $('victorySub').textContent = `Defeated ${rInfo.opponent}. Next: ${nextInfo.title} in ${Engine.getArena(nextInfo.arenaId).name}.`;
        $('btnRematch').textContent = `Advance to ${nextInfo.title} →`;
        $('btnRematch').dataset.action = 'next-round';
      } else if (won) {
        crestEl.textContent = '🏆';
        $('victoryTitle').textContent = 'Royal Cup Champion!';
        $('victorySub').textContent = `Won all 3 rounds! Total Cups: ${progress.cupsWon}.`;
        $('btnRematch').textContent = 'Play New Cup';
        $('btnRematch').dataset.action = 'new-cup';
      } else {
        crestEl.textContent = '⚔️';
        $('victoryTitle').textContent = `Eliminated in ${rInfo.title}`;
        $('victorySub').textContent = `${rInfo.opponent} advances. Retry the ${rInfo.title}!`;
        $('btnRematch').textContent = 'Retry Round';
        $('btnRematch').dataset.action = 'retry-round';
      }
      $('vicName0').textContent = players[0] ? players[0].name : 'You';
      $('vicName1').textContent = players[1] ? players[1].name : 'AI';
      $('vicScore0').textContent = String(match.points[0]);
      $('vicScore1').textContent = String(match.points[1]);
    } else {
      const wName = (players[winner] && players[winner].name) || `Player ${winner + 1}`;
      $('victoryTitle').textContent = mode === 'spectator'
        ? `${wName} Wins!`
        : (mode === 'online'
          ? (winner === mySeat ? 'Victory! You Won!' : `${wName} Wins`)
          : `${wName} Wins!`);
      $('victorySub').textContent = match.ruleMode === 'freestyle'
        ? `First to ${Engine.FREESTYLE_TARGET} points in ${match.shotCount} shots.`
        : `Cleared all coins in ${match.shotCount} shots.`;
      $('vicName0').textContent = players[0] ? players[0].name : 'White';
      $('vicName1').textContent = players[1] ? players[1].name : 'Black';
      $('vicScore0').textContent = String(match.points[0]);
      $('vicScore1').textContent = String(match.points[1]);
      $('btnRematch').textContent = mode === 'online' ? 'Request Rematch' : 'Play Again';
      $('btnRematch').dataset.action = 'rematch';
    }
    $('victoryModal').classList.remove('hidden');
  }

  // ---------- Start Local / AI / Tournament / Trick-Shot Matches ----------
  function startLocalMatch(newMode) {
    if (aiTimer) clearTimeout(aiTimer);
    aiSlideAnim = null;
    remoteAim = null;
    if (mode === 'online' || mode === 'spectator') {
      wsSend({ type: 'ROOM_LEAVE' });
    }
    tournamentActive = false;
    tournamentRound = 0;
    activeChallengeId = null;
    mode = newMode;
    flipView = false;
    mySeat = 0;
    roomCode = null;
    reconnectToken = null;
    watchCount = 0;

    const cleanName = ($('playerNameInput').value || prefs.name || 'Champion').trim().slice(0, 20) || 'Champion';
    prefs.name = cleanName;
    savePrefs();

    players = newMode === 'ai'
      ? [
          { name: cleanName, strikerSkin: prefs.strikerSkin, avatar: 0 },
          { name: `AI ${prefs.aiDiff.charAt(0).toUpperCase() + prefs.aiDiff.slice(1)}`, strikerSkin: 'obsidian', avatar: 1 }
        ]
      : [
          { name: `${cleanName} (W)`, strikerSkin: prefs.strikerSkin, avatar: 0 },
          { name: 'Player 2 (B)', strikerSkin: 'emerald', avatar: 1 }
        ];

    match = new Engine.CarromMatch({
      ruleMode: prefs.ruleMode,
      arenaId: prefs.arenaId,
      x2Pocket: Math.floor(Math.random() * 4)
    });
    particles.length = 0;
    dropAnims.length = 0;
    floatTexts.length = 0;
    boardCacheKey = '';

    $('lobbyModal').classList.add('hidden');
    $('victoryModal').classList.add('hidden');
    updateHUD();
    showToast(`${Engine.getArena(prefs.arenaId).name} — Break!`);
    addChatLine('', `Started ${prefs.ruleMode.toUpperCase()} match (${newMode === 'ai' ? 'vs AI' : 'Pass & Play'}).`, true);
  }

  function startTournament(roundNum) {
    if (aiTimer) clearTimeout(aiTimer);
    aiSlideAnim = null;
    remoteAim = null;
    if (mode === 'online' || mode === 'spectator') wsSend({ type: 'ROOM_LEAVE' });

    const rIdx = Math.max(1, Math.min(Engine.TOURNAMENT_ROUNDS.length, roundNum || 1)) - 1;
    const rInfo = Engine.TOURNAMENT_ROUNDS[rIdx];

    tournamentActive = true;
    tournamentRound = rInfo.round;
    activeChallengeId = null;
    mode = 'ai';
    flipView = false;
    mySeat = 0;
    roomCode = null;
    watchCount = 0;

    prefs.aiDiff = rInfo.diff;
    prefs.arenaId = rInfo.arenaId;
    const cleanName = ($('playerNameInput').value || prefs.name || 'Champion').trim().slice(0, 20) || 'Champion';
    prefs.name = cleanName;
    savePrefs();

    players = [
      { name: cleanName, strikerSkin: prefs.strikerSkin, avatar: 0 },
      { name: rInfo.opponent, strikerSkin: rInfo.round === 3 ? 'crimson' : 'obsidian', avatar: 1 }
    ];
    match = new Engine.CarromMatch({
      ruleMode: rInfo.ruleMode,
      arenaId: rInfo.arenaId,
      x2Pocket: Math.floor(Math.random() * 4)
    });
    particles.length = 0;
    dropAnims.length = 0;
    floatTexts.length = 0;
    boardCacheKey = '';

    $('lobbyModal').classList.add('hidden');
    $('victoryModal').classList.add('hidden');
    updateHUD();
    showToast(`Royal Cup ${rInfo.title} — ${Engine.getArena(rInfo.arenaId).name}`);
    addChatLine('', `🏆 Royal Cup Round ${rInfo.round}: vs ${rInfo.opponent} (${rInfo.title}).`, true);
  }

  function startChallenge(challengeId) {
    if (aiTimer) clearTimeout(aiTimer);
    aiSlideAnim = null;
    remoteAim = null;
    if (mode === 'online' || mode === 'spectator') wsSend({ type: 'ROOM_LEAVE' });

    tournamentActive = false;
    tournamentRound = 0;
    activeChallengeId = challengeId;
    mode = 'challenge';
    flipView = false;
    mySeat = 0;
    roomCode = null;
    watchCount = 0;

    const cleanName = ($('playerNameInput').value || prefs.name || 'Champion').trim().slice(0, 20) || 'Champion';
    prefs.name = cleanName;
    savePrefs();

    match = Engine.createTrickShotMatch(challengeId);
    players = [
      { name: cleanName, strikerSkin: prefs.strikerSkin, avatar: 0 },
      { name: `Par ${match.challenge.par}`, strikerSkin: 'ivory', avatar: 1 }
    ];
    particles.length = 0;
    dropAnims.length = 0;
    floatTexts.length = 0;
    boardCacheKey = '';

    $('lobbyModal').classList.add('hidden');
    $('victoryModal').classList.add('hidden');
    updateHUD();
    showToast(`${match.challenge.name} — Par ${match.challenge.par}`);
    addChatLine('', `🎯 Trick Shot: ${match.challenge.name}. ${match.challenge.description}`, true);
  }

  // ---------- WebSocket Multiplayer ----------
  function getTargetWsUrl() {
    if (customWsUrl && /^wss?:\/\//i.test(customWsUrl)) return customWsUrl;
    if (IS_ANDROID_APP) return null;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  function connectWS(overrideUrl) {
    if (overrideUrl) {
      customWsUrl = overrideUrl.trim();
      prefs.lanServerUrl = customWsUrl;
      savePrefs();
      if (ws) { try { ws.close(); } catch (_) {} ws = null; }
    }
    const url = getTargetWsUrl();
    if (!url) {
      $('netStatusDot').classList.remove('online');
      $('netStatusText').textContent = 'Offline App';
      return;
    }
    if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
    try {
      ws = new WebSocket(url);
    } catch (_) {
      return;
    }

    ws.addEventListener('open', () => {
      wsOpen = true;
      $('netStatusDot').classList.add('online');
      $('netStatusText').textContent = IS_ANDROID_APP ? 'LAN Connected' : 'Server Online';
      wsSend({
        type: 'HELLO',
        name: prefs.name,
        avatar: 0,
        lvl: 12,
        strikerSkin: prefs.strikerSkin
      });
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (wsOpen) wsSend({ type: 'PING', t: Date.now() });
      }, 4500);
      wsSend({ type: 'PING', t: Date.now() });
      updateHUD();
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      handleWSMessage(msg);
    });

    ws.addEventListener('close', () => {
      wsOpen = false;
      $('netStatusDot').classList.remove('online');
      $('netStatusText').textContent = IS_ANDROID_APP ? 'Offline App' : 'Offline Play';
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      updateHUD();
      if (!IS_ANDROID_APP) setTimeout(() => connectWS(), 3500);
    });
  }

  function wsSend(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function handleWSMessage(msg) {
    switch (msg.type) {
      case 'PONG': {
        if (typeof msg.t === 'number') {
          rttMs = Math.max(1, Date.now() - msg.t);
          $('metaRttRow').classList.remove('hidden');
          $('metaRtt').textContent = `${rttMs} ms`;
        }
        break;
      }

      case 'ROOM_CREATED': {
        roomCode = msg.code;
        reconnectToken = msg.reconnectToken;
        mySeat = 0;
        mode = 'online';
        tournamentActive = false;
        activeChallengeId = null;
        flipView = false;
        $('lobbyModal').classList.add('hidden');
        addChatLine('', `Private room ${roomCode} created. Share the code to play!`, true);
        showToast(`Room ${roomCode} created — waiting for opponent`);
        updateHUD();
        break;
      }

      case 'QUEUE_STATUS': {
        searchingQueue = msg.state === 'searching';
        $('queueBanner').classList.toggle('hidden', !searchingQueue);
        $('queueBannerText').textContent = searchingQueue
          ? `Searching ${msg.ruleMode} in ${Engine.getArena(msg.arenaId).name}…`
          : '';
        break;
      }

      case 'MATCH_START':
      case 'MATCH_RESTORED': {
        if (aiTimer) clearTimeout(aiTimer);
        aiSlideAnim = null;
        remoteAim = null;
        searchingQueue = false;
        tournamentActive = false;
        activeChallengeId = null;
        $('queueBanner').classList.add('hidden');
        $('lobbyModal').classList.add('hidden');
        $('victoryModal').classList.add('hidden');

        roomCode = msg.code;
        if (msg.reconnectToken) reconnectToken = msg.reconnectToken;
        watchCount = msg.watchCount || 0;
        mode = msg.role === 'spectator' ? 'spectator' : 'online';
        mySeat = typeof msg.seat === 'number' ? msg.seat : -1;
        flipView = mode === 'online' && mySeat === 1;
        players = msg.players || players;

        match = new Engine.CarromMatch({
          ruleMode: msg.ruleMode,
          arenaId: msg.arenaId,
          x2Pocket: msg.snapshot ? msg.snapshot.x2Pocket : 0
        });
        if (msg.snapshot) match.loadSnapshot(msg.snapshot);
        boardCacheKey = '';
        updateHUD();
        showToast(msg.type === 'MATCH_RESTORED' ? 'Reconnected to match!' : (mode === 'spectator' ? `Spectating ${roomCode}` : 'Online match started!'));
        addChatLine('', msg.type === 'MATCH_RESTORED' ? 'Connection restored.' : `Joined room ${roomCode} as ${mode === 'spectator' ? 'spectator' : 'Seat ' + (mySeat + 1)}.`, true);
        break;
      }

      case 'SLIDE': {
        if (match.striker && match.phase === 'aim') {
          match.striker.x = msg.x;
        }
        break;
      }

      case 'AIM': {
        remoteAim = msg.aiming ? msg : null;
        break;
      }

      case 'STRIKE_STARTED': {
        remoteAim = null;
        match.phase = 'simulating';
        match.shotCount = msg.shotCount || match.shotCount;
        AudioFX.playClack((msg.power || 0.7) * 16);
        updateHUD();
        break;
      }

      case 'PHYSICS_FRAME': {
        if (Array.isArray(msg.frame)) {
          for (let i = 0; i < msg.frame.length && i < match.pieces.length; i++) {
            const f = msg.frame[i];
            match.pieces[i].x = f[0];
            match.pieces[i].z = f[1];
            match.pieces[i].state = f[2] === 1 ? 'active' : 'pocketed';
          }
        }
        triggerFXFromStep(msg.hits, msg.pockets);
        break;
      }

      case 'TURN_STATE': {
        if (msg.snapshot) match.loadSnapshot(msg.snapshot);
        handleTurnSettled(msg.summary);
        break;
      }

      case 'MATCH_OVER': {
        if (msg.snapshot) match.loadSnapshot(msg.snapshot);
        updateHUD();
        showVictoryModal(msg.winner);
        break;
      }

      case 'SPECTATOR_COUNT': {
        watchCount = msg.watchCount || 0;
        $('metaWatchers').textContent = String(watchCount);
        break;
      }

      case 'CHAT': {
        addChatLine(msg.name, msg.text, false);
        break;
      }

      case 'EMOJI': {
        showEmojiBubble(msg.emoji, msg.seat);
        addChatLine(msg.name, msg.emoji, false);
        break;
      }

      case 'OPPONENT_DISCONNECTED': {
        showToast('Opponent disconnected — waiting for reconnect…');
        addChatLine('', 'Opponent disconnected briefly.', true);
        break;
      }

      case 'OPPONENT_RECONNECTED': {
        showToast('Opponent reconnected!');
        addChatLine('', 'Opponent reconnected.', true);
        break;
      }

      case 'ERROR': {
        showToast(msg.message || 'Server error');
        break;
      }
    }
  }

  // ---------- Lobby & Picker Builders ----------
  function buildChallengePicker() {
    const wrap = $('challengePicker');
    if (!wrap) return;
    wrap.innerHTML = '';
    (Engine.TRICK_SHOTS || []).forEach((ch) => {
      const earned = Number(progress.challengeStars[ch.id]) || 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'challenge-card';
      const top = document.createElement('div');
      top.className = 'challenge-card-top';
      const nm = document.createElement('span');
      nm.textContent = ch.name;
      const st = document.createElement('span');
      st.className = 'challenge-stars';
      st.textContent = '★'.repeat(earned) + '☆'.repeat(3 - earned);
      top.appendChild(nm);
      top.appendChild(st);
      const sub = document.createElement('div');
      sub.className = 'challenge-card-sub';
      sub.textContent = `${Engine.getArena(ch.arenaId).name.split(' ')[0]} · Par ${ch.par} · Max ${ch.maxShots}`;
      btn.appendChild(top);
      btn.appendChild(sub);
      btn.addEventListener('click', () => startChallenge(ch.id));
      wrap.appendChild(btn);
    });
  }

  function buildPickers() {
    const arenaWrap = $('arenaPicker');
    arenaWrap.innerHTML = '';
    Engine.ARENAS.forEach((a) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'arena-swatch' + (prefs.arenaId === a.id ? ' active' : '');
      const chip = document.createElement('div');
      chip.className = 'swatch-chip';
      chip.style.background = `linear-gradient(135deg, ${a.deckLight}, ${a.deckDark})`;
      chip.style.borderColor = a.frameMid;
      const lbl = document.createElement('span');
      lbl.textContent = a.name.split(' ')[0];
      btn.appendChild(chip);
      btn.appendChild(lbl);
      btn.addEventListener('click', () => {
        prefs.arenaId = a.id;
        savePrefs();
        if (mode !== 'online' && mode !== 'spectator') {
          match.arenaId = a.id;
          boardCacheKey = '';
          updateHUD();
        }
        buildPickers();
      });
      arenaWrap.appendChild(btn);
    });

    const skinWrap = $('skinPicker');
    skinWrap.innerHTML = '';
    Engine.STRIKER_SKINS.forEach((s) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'skin-btn' + (prefs.strikerSkin === s.id ? ' active' : '');
      const disc = document.createElement('div');
      disc.className = 'skin-disc';
      disc.style.background = `radial-gradient(circle at 35% 30%, ${s.shine}, ${s.body})`;
      disc.style.borderColor = s.rim;
      const lbl = document.createElement('span');
      lbl.textContent = s.name.split(' ')[0];
      btn.appendChild(disc);
      btn.appendChild(lbl);
      btn.addEventListener('click', () => {
        prefs.strikerSkin = s.id;
        savePrefs();
        if (players[mySeat]) players[mySeat].strikerSkin = s.id;
        buildPickers();
      });
      skinWrap.appendChild(btn);
    });

    buildChallengePicker();
  }

  function bindSegmented(containerId, attr, prefKey) {
    const el = $(containerId);
    el.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset[attr] === prefs[prefKey]);
      btn.addEventListener('click', () => {
        prefs[prefKey] = btn.dataset[attr];
        savePrefs();
        el.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
  }

  const OFFLINE_LEADERBOARD = [
    { rank: 1, name: 'Vikram_Mumbai', lvl: 42, arena: 'Mumbai Club', wins: 318, trophies: 2840 },
    { rank: 2, name: 'Priya_Striker', lvl: 39, arena: 'Jaipur Palace', wins: 284, trophies: 2690 },
    { rank: 3, name: 'Arjun_Queen', lvl: 36, arena: 'Delhi Royal', wins: 249, trophies: 2510 },
    { rank: 4, name: 'Neha_Precision', lvl: 33, arena: 'London Parlour', wins: 215, trophies: 2380 },
    { rank: 5, name: 'Kabir_Gold', lvl: 30, arena: 'Dubai Lounge', wins: 192, trophies: 2215 }
  ];

  async function openLeaderboard() {
    $('leaderboardModal').classList.remove('hidden');
    const summary = $('localStatsSummary');
    if (summary) {
      summary.innerHTML = `<span>Wins: <strong>${progress.matchesWon}</strong></span><span>Royal Cups: <strong>${progress.cupsWon} 🏆</strong></span><span>Challenge Stars: <strong>${getTotalChallengeStars()}/${(Engine.TRICK_SHOTS || []).length * 3} ★</strong></span>`;
    }
    const body = $('leaderboardBody');
    body.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--ivory-muted);">Loading…</td></tr>';

    const renderRows = (rows) => {
      body.innerHTML = '';
      rows.forEach((row) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><strong>${row.rank}</strong></td>
          <td>${escapeHtml(row.name)} <span style="color:var(--ivory-muted);font-size:0.72rem;">Lv.${row.lvl}</span></td>
          <td style="color:var(--ivory-muted);">${escapeHtml(row.arena)}</td>
          <td>${row.wins}</td>
          <td style="color:var(--brass-bright);font-weight:700;">${row.trophies}</td>
        `;
        body.appendChild(tr);
      });
    };

    if (IS_ANDROID_APP) {
      renderRows(OFFLINE_LEADERBOARD);
      return;
    }

    try {
      const res = await fetch('/api/leaderboard');
      const data = await res.json();
      renderRows(data.leaderboard || OFFLINE_LEADERBOARD);
    } catch (_) {
      renderRows(OFFLINE_LEADERBOARD);
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Android native Back button hook
  window.CarromHandleBack = function () {
    const modals = ['victoryModal', 'leaderboardModal', 'lobbyModal'];
    for (let i = 0; i < modals.length; i++) {
      const m = $(modals[i]);
      if (m && !m.classList.contains('hidden')) {
        m.classList.add('hidden');
        return true;
      }
    }
    return false;
  };

  // ---------- Wire UI Events ----------
  function bindUI() {
    $('playerNameInput').value = prefs.name;
    bindSegmented('ruleModeSeg', 'rule', 'ruleMode');
    bindSegmented('aiDiffSeg', 'diff', 'aiDiff');
    buildPickers();

    // Hide browser APK download buttons when already running inside Android APK
    if (IS_ANDROID_APP) {
      if ($('btnDownloadApk')) $('btnDownloadApk').classList.add('hidden');
      if ($('btnLobbyDownloadApk')) $('btnLobbyDownloadApk').classList.add('hidden');
      if ($('lanServerRow')) $('lanServerRow').classList.remove('hidden');
      if ($('lanServerInput')) $('lanServerInput').value = customWsUrl;
      $('netStatusText').textContent = 'Offline App';
    } else if ($('btnLobbyDownloadApk')) {
      $('btnLobbyDownloadApk').classList.remove('hidden');
    }

    $('btnMute').textContent = AudioFX.isMuted() ? '🔇' : '🔊';
    $('btnMute').addEventListener('click', () => {
      const m = AudioFX.toggleMute();
      $('btnMute').textContent = m ? '🔇' : '🔊';
    });

    $('btnOpenLobby').addEventListener('click', () => {
      buildChallengePicker();
      $('lobbyModal').classList.remove('hidden');
    });
    $('btnCloseLobby').addEventListener('click', () => $('lobbyModal').classList.add('hidden'));
    $('btnLeaderboard').addEventListener('click', openLeaderboard);
    $('btnCloseLb').addEventListener('click', () => $('leaderboardModal').classList.add('hidden'));

    $('btnStartAI').addEventListener('click', () => startLocalMatch('ai'));
    $('btnStartLocal').addEventListener('click', () => startLocalMatch('local'));
    $('btnStartTournament').addEventListener('click', () => startTournament(1));
    $('btnRetryChallenge').addEventListener('click', () => {
      if (activeChallengeId) startChallenge(activeChallengeId);
    });

    $('btnQuickRestart').addEventListener('click', () => {
      if (mode === 'challenge' && activeChallengeId) startChallenge(activeChallengeId);
      else if (tournamentActive) startTournament(tournamentRound);
      else if (mode === 'ai' || mode === 'local') startLocalMatch(mode);
    });
    $('btnLeaveOrForfeit').addEventListener('click', () => {
      if (mode === 'online' && match.phase !== 'gameover') {
        wsSend({ type: 'FORFEIT' });
      } else {
        buildChallengePicker();
        $('lobbyModal').classList.remove('hidden');
      }
    });

    $('btnRematch').addEventListener('click', () => {
      const action = $('btnRematch').dataset.action || 'rematch';
      if (action === 'next-challenge') {
        const idx = Engine.TRICK_SHOTS.findIndex((c) => c.id === activeChallengeId);
        const nextCh = Engine.TRICK_SHOTS[idx + 1] || Engine.TRICK_SHOTS[0];
        startChallenge(nextCh.id);
      } else if (action === 'retry-challenge') {
        startChallenge(activeChallengeId);
      } else if (action === 'next-round') {
        startTournament(tournamentRound + 1);
      } else if (action === 'retry-round') {
        startTournament(tournamentRound);
      } else if (action === 'new-cup') {
        startTournament(1);
      } else if (mode === 'online') {
        wsSend({ type: 'REMATCH' });
        showToast('Rematch requested — waiting for opponent');
      } else {
        startLocalMatch(mode);
      }
    });
    $('btnVictoryLobby').addEventListener('click', () => {
      $('victoryModal').classList.add('hidden');
      buildChallengePicker();
      $('lobbyModal').classList.remove('hidden');
    });

    if ($('btnConnectLan')) {
      $('btnConnectLan').addEventListener('click', () => {
        const u = ($('lanServerInput').value || '').trim();
        if (!/^wss?:\/\//i.test(u)) return showToast('Enter ws://host:port/ws');
        connectWS(u);
        showToast('Connecting to LAN server…');
      });
    }

    $('btnQueueJoin').addEventListener('click', () => {
      if (!wsOpen) return showToast(IS_ANDROID_APP ? 'Connect a LAN server URL first' : 'Connecting to server… please retry');
      prefs.name = ($('playerNameInput').value || 'Champion').trim().slice(0, 20) || 'Champion';
      savePrefs();
      wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
      wsSend({ type: 'QUEUE_JOIN', ruleMode: prefs.ruleMode, arenaId: prefs.arenaId });
    });
    $('btnCancelQueue').addEventListener('click', () => wsSend({ type: 'QUEUE_LEAVE' }));

    $('btnCreateRoom').addEventListener('click', () => {
      if (!wsOpen) return showToast(IS_ANDROID_APP ? 'Connect a LAN server URL first' : 'Connecting to server… please retry');
      prefs.name = ($('playerNameInput').value || 'Champion').trim().slice(0, 20) || 'Champion';
      savePrefs();
      wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
      wsSend({ type: 'ROOM_CREATE', ruleMode: prefs.ruleMode, arenaId: prefs.arenaId });
    });

    $('btnJoinRoom').addEventListener('click', () => {
      if (!wsOpen) return showToast(IS_ANDROID_APP ? 'Connect a LAN server URL first' : 'Connecting to server… please retry');
      const code = ($('joinCodeInput').value || '').trim().toUpperCase();
      if (!code) return showToast('Enter a room code first');
      prefs.name = ($('playerNameInput').value || 'Champion').trim().slice(0, 20) || 'Champion';
      savePrefs();
      wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
      wsSend({ type: 'ROOM_JOIN', code });
    });

    $('btnCopyRoom').addEventListener('click', () => {
      if (!roomCode) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(roomCode).then(() => showToast(`Copied ${roomCode}`)).catch(() => showToast(roomCode));
      } else {
        showToast(roomCode);
      }
    });

    // Emoji quick buttons
    document.querySelectorAll('.emoji-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.emoji;
        if (mode === 'online' || mode === 'spectator') {
          wsSend({ type: 'EMOJI', emoji });
        } else {
          showEmojiBubble(emoji, match.turn);
          addChatLine(players[match.turn] ? players[match.turn].name : 'You', emoji, false);
        }
      });
    });

    // Chat form
    $('chatForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const input = $('chatInput');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      if (mode === 'online' || mode === 'spectator') {
        wsSend({ type: 'CHAT', text });
      } else {
        addChatLine(prefs.name || 'You', text, false);
      }
    });

    // Close modals on backdrop click
    ['lobbyModal', 'leaderboardModal'].forEach((id) => {
      $(id).addEventListener('click', (ev) => {
        if (ev.target === $(id)) $(id).classList.add('hidden');
      });
    });
  }

  // Boot immediately with an interactive AI table ready to play!
  bindUI();
  updateHUD();
  addChatLine('', 'Drag the striker back to aim & shoot, or open New Match for Royal Cup & Trick Shots.', true);
  connectWS();
  requestAnimationFrame(loop);
})();
