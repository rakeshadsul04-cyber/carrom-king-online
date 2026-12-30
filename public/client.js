/* =========================================================
   Carrom King 3D — Royal 3D Perspective Client & Share Suite
   Features: True 3D pinhole perspective & 2D toggle, chunky
   3D extruded coins, solid-gold filigree striker, Power Shot,
   Bank-Shot reflection preview, Undo, Trails, Streaks,
   Royal Cup Tournament, 5 Trick Shots, LAN/Online MP &
   Friend-Sharing Suite (QR Code, WhatsApp, Score Card PNG).
   ========================================================= */
(function () {
  'use strict';

  const Engine = window.CarromEngine;
  const AudioFX = window.CarromAudio;
  const QR = window.CarromQR;

  const APK_RELEASE_URL = 'https://github.com/rakeshadsul04-cyber/carrom-king-online/raw/v1.5.0/releases/carrom-king-v1.5.apk';
  const DEFAULT_CLOUD_WS_URL = 'wss://carrom-king-online-1033240355039.asia-southeast1.run.app/ws';

  const CANVAS_SIZE = 900;
  const HALF_CANVAS = CANVAS_SIZE / 2;
  const PLAY_PX_2D = CANVAS_SIZE - 136;
  const PX_PER_UNIT_2D = PLAY_PX_2D / (Engine.BOARD_HALF * 2);

  // Tuned 3D pinhole camera (fits outer ±5.75 rosewood frame cleanly inside 900×900)
  const CAM_Y = 14.5;
  const CAM_Z = 9.2;
  const LOOK_Z = -0.30;
  const FOV_SCALE = 1005;
  const CENTER_Y_3D = 458;

  const FLen = Math.hypot(CAM_Y, CAM_Z - LOOK_Z);
  const CAM_F = { x: 0, y: -CAM_Y / FLen, z: -(CAM_Z - LOOK_Z) / FLen };
  const CAM_R = { x: 1, y: 0, z: 0 };
  const CAM_U = { x: 0, y: -CAM_F.z, z: CAM_F.y };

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

  const $ = (id) => document.getElementById(id);
  const canvas = $('boardCanvas');
  const ctx = canvas.getContext('2d');
  const boardWrap = $('boardWrap');
  const strikerSlider = $('strikerSlider');
  const strikerSliderTop = $('strikerSliderTop');

  let boardCache = null;
  let boardCacheKey = '';

  // User preferences
  let prefs = {
    name: 'Champion',
    player2Name: 'Player 2',
    avatar: 0,
    ruleMode: 'classic',
    arenaId: 'mumbai',
    aiDiff: 'pro',
    strikerSkin: 'filigree',
    puckSkin: 'classic',
    lanServerUrl: '',
    view3D: true,
    bankAim: true,
    matchFormat: 'single',
    shotTimeP0: 5,
    shotTimeP1: 5
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_PREFS) || '{}');
    if (saved && typeof saved === 'object') {
      prefs = Object.assign(prefs, saved);
    }
  } catch (_) {}
  if (typeof prefs.view3D !== 'boolean') prefs.view3D = true;
  if (typeof prefs.bankAim !== 'boolean') prefs.bankAim = true;
  if (typeof prefs.player2Name !== 'string' || !prefs.player2Name.trim()) prefs.player2Name = 'Player 2';
  if (!Number.isInteger(prefs.avatar) || prefs.avatar < 0 || prefs.avatar >= (Engine.AVATARS ? Engine.AVATARS.length : 8)) prefs.avatar = 0;
  prefs.puckSkin = Engine.getPuckSkin ? Engine.getPuckSkin(prefs.puckSkin).id : 'classic';
  if (prefs.matchFormat === '4game') prefs.matchFormat = '3game';
  if (prefs.matchFormat === '6game') prefs.matchFormat = '5game';
  prefs.matchFormat = Engine.getMatchFormat(prefs.matchFormat).id;
  if (typeof prefs.shotTimeP0 !== 'number') prefs.shotTimeP0 = 5;
  if (typeof prefs.shotTimeP1 !== 'number') prefs.shotTimeP1 = 5;

  function getSyncProfilePayload() {
    return {
      name: prefs.name,
      coins: progress.coins,
      lvl: Math.max(1, 1 + Math.floor((progress.matchesWon || 0) / 3)),
      wins: progress.matchesWon || 0,
      strikerSkin: prefs.strikerSkin || 'filigree'
    };
  }

  window.carromGetLocalProfile = getSyncProfilePayload;
  window.carromApplyCloudProfile = (remote) => {
    if (!remote || typeof remote !== 'object') return;
    if (typeof remote.coins === 'number' && remote.coins > progress.coins) {
      progress.coins = remote.coins;
    }
    if (typeof remote.wins === 'number' && remote.wins > progress.matchesWon) {
      progress.matchesWon = remote.wins;
    }
    if (typeof remote.name === 'string' && remote.name.trim() && prefs.name === 'Champion') {
      prefs.name = remote.name.trim().slice(0, 20);
    }
    try { localStorage.setItem(STORAGE_PREFS, JSON.stringify(prefs)); } catch (_) {}
    try { localStorage.setItem(STORAGE_PROGRESS, JSON.stringify(progress)); } catch (_) {}
    if (typeof refreshHomeHub === 'function') refreshHomeHub();
  };

  function savePrefs() {
    try { localStorage.setItem(STORAGE_PREFS, JSON.stringify(prefs)); } catch (_) {}
    if (typeof window.carromFirebaseSyncProfile === 'function') {
      window.carromFirebaseSyncProfile(getSyncProfilePayload());
    }
  }

  let progress = { cupsWon: 0, matchesWon: 0, coins: 25000, challengeStars: {} };
  try {
    const sp = JSON.parse(localStorage.getItem(STORAGE_PROGRESS) || '{}');
    if (sp && typeof sp === 'object') {
      progress.cupsWon = Number(sp.cupsWon) || 0;
      progress.matchesWon = Number(sp.matchesWon) || 0;
      progress.coins = Number.isFinite(Number(sp.coins)) ? Math.max(0, Number(sp.coins)) : 25000;
      progress.challengeStars = (sp.challengeStars && typeof sp.challengeStars === 'object') ? sp.challengeStars : {};
    }
  } catch (_) {}

  function saveProgress() {
    try { localStorage.setItem(STORAGE_PROGRESS, JSON.stringify(progress)); } catch (_) {}
    if (typeof window.carromFirebaseSyncProfile === 'function') {
      window.carromFirebaseSyncProfile(getSyncProfilePayload());
    }
  }

  function applyThemeVars() {
    const arena = Engine.getArena(match ? match.arenaId : prefs.arenaId);
    const skin = Engine.getStrikerSkin(prefs.strikerSkin);
    const rootStyle = document.documentElement.style;
    if (arena.tableBgTop) rootStyle.setProperty('--table-bg-top', arena.tableBgTop);
    if (arena.tableBgBot) rootStyle.setProperty('--table-bg-bot', arena.tableBgBot);
    rootStyle.setProperty('--thumb-body', skin.body);
    rootStyle.setProperty('--thumb-rim', skin.rim);
    rootStyle.setProperty('--thumb-glyph', skin.glyph);
  }

  function getTotalChallengeStars() {
    let sum = 0;
    (Engine.TRICK_SHOTS || []).forEach((c) => { sum += Number(progress.challengeStars[c.id]) || 0; });
    return sum;
  }

  // Runtime state
  let mode = 'ai';
  let tournamentActive = false;
  let tournamentRound = 0;
  let activeChallengeId = null;
  let match = new Engine.CarromMatch({ ruleMode: prefs.ruleMode, arenaId: prefs.arenaId, x2Pocket: 1 });
  let players = [
    { name: prefs.name || 'Champion', strikerSkin: prefs.strikerSkin, avatar: prefs.avatar },
    { name: 'AI Pro', strikerSkin: 'obsidian', avatar: 1 }
  ];
  let mySeat = 0;
  let flipView = false;
  let roomCode = null;
  let activeOtp = null;
  let activePrize = Engine.getArena(prefs.arenaId).prizePool || 2000;
  let reconnectToken = null;
  let watchCount = 0;
  let rttMs = null;

  // Gameplay v1.1 / v1.2 / v1.4 states
  let powerCharges = 1;
  let powerArmed = false;
  let undoStack = null; // pre-shot snapshot in solo offline modes
  let matchFormat = prefs.matchFormat || 'single';
  let totalBoards = Engine.getMatchFormat(matchFormat).totalBoards;
  let durationSec = Engine.getMatchFormat(matchFormat).durationSec;
  let boardNum = 1;
  let seriesWins = [0, 0];
  let seriesPoints = [0, 0];
  let shotTimes = [prefs.shotTimeP0, prefs.shotTimeP1];
  let matchTimeLeft = durationSec;
  let turnTimerSec = shotTimes[0] || 0;
  let turnTimerAcc = 0;
  let matchClockAcc = 0;
  let localClockArmed = false;
  let localPaused = false;
  let waitingForFriend = false;
  let pendingAutoWhatsApp = false;
  let nextBoardLocalTimer = null;
  let lockedAim = null; // { dx, dz, power }
  let activeShareTab = 'apk'; // 'apk' | 'room'
  let activeShopTab = 'strikers'; // 'strikers' | 'pucks' | 'avatars'
  let practiceTool = null; // 'white' | 'black' | 'queen' | null
  let draggingCoin = null;
  let pendingDeepJoin = null;
  let pendingDeepOtp = null;

  // Admin OTP Multiplayer state
  let isAdminAuthed = false;
  let adminHostPlays = false;
  let adminPasses = [];
  let selectedAdminPass = null;

  // Online Players Search & Challenge state
  let bothSideSliders = false;
  let onlinePlayersList = [];
  let playerFilter = 'all';
  let pendingIncomingChallenge = null;
  let pendingOutgoingChallengeId = null;

  // WebSocket state
  let ws = null;
  let wsOpen = false;
  let pingTimer = null;
  let searchingQueue = false;
  let customWsUrl = prefs.lanServerUrl || '';

  // Aiming & interaction
  let draggingAim = false;
  let draggingSlide = false;
  let aimDx = 0;
  let aimDz = -1;
  let aimPower = 0;
  let pointerId = null;
  let remoteAim = null;
  let aiTimer = null;
  let aiSlideAnim = null;

  // FX
  const particles = [];
  const dropAnims = [];
  const floatTexts = [];
  const trails = new Map(); // piece.id -> [{ x, z, y, isBoost }]
  let shakeTime = 0;
  let shakeMag = 0;
  let lastFrameTime = performance.now();
  let accumulator = 0;
  let toastTimer = null;
  let speechTimer = null;
  let lastSlideSend = 0;
  let lastAimSend = 0;
  let shotWasBoost = false;

  // ---------- 3D / 2D Projection & Exact Inverse Picking ----------
  function projectWorld(wx, wy, wz) {
    const sx = flipView ? -wx : wx;
    const sz = flipView ? -wz : wz;
    if (!prefs.view3D) {
      return {
        x: HALF_CANVAS + sx * PX_PER_UNIT_2D,
        y: HALF_CANVAS + sz * PX_PER_UNIT_2D - wy * PX_PER_UNIT_2D * 0.25,
        scale: PX_PER_UNIT_2D,
        depth: 10
      };
    }
    const dx = sx;
    const dy = wy - CAM_Y;
    const dz = sz - CAM_Z;
    const cx = dx * CAM_R.x + dy * CAM_R.y + dz * CAM_R.z;
    const cy = dx * CAM_U.x + dy * CAM_U.y + dz * CAM_U.z;
    const cz = dx * CAM_F.x + dy * CAM_F.y + dz * CAM_F.z;
    const safeZ = Math.max(0.5, cz);
    const k = FOV_SCALE / safeZ;
    return {
      x: HALF_CANVAS + cx * k,
      y: CENTER_Y_3D - cy * k,
      scale: k,
      depth: safeZ
    };
  }

  function wToC(wx, wz) {
    return projectWorld(wx, 0, wz);
  }

  function cToW(sx, sy) {
    if (!prefs.view3D) {
      const lx = (sx - HALF_CANVAS) / PX_PER_UNIT_2D;
      const lz = (sy - HALF_CANVAS) / PX_PER_UNIT_2D;
      return { x: flipView ? -lx : lx, z: flipView ? -lz : lz };
    }
    const nx = (sx - HALF_CANVAS) / FOV_SCALE;
    const ny = (CENTER_Y_3D - sy) / FOV_SCALE;
    const dirX = CAM_R.x * nx + CAM_U.x * ny + CAM_F.x;
    const dirY = CAM_R.y * nx + CAM_U.y * ny + CAM_F.y;
    const dirZ = CAM_R.z * nx + CAM_U.z * ny + CAM_F.z;
    if (Math.abs(dirY) < 1e-4) return { x: 0, z: 0 };
    const t = -CAM_Y / dirY;
    const lx = dirX * t;
    const lz = CAM_Z + dirZ * t;
    return { x: flipView ? -lx : lx, z: flipView ? -lz : lz };
  }

  function pointerToCanvas(ev) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left) * (CANVAS_SIZE / Math.max(1, rect.width)),
      y: (ev.clientY - rect.top) * (CANVAS_SIZE / Math.max(1, rect.height))
    };
  }

  function canLocalControl() {
    if (match.phase !== 'aim') return false;
    if (mode === 'spectator') return false;
    if (mode === 'online') return match.turn === mySeat;
    if (mode === 'ai' || mode === 'challenge' || mode === 'practice') return match.turn === 0;
    return true;
  }

  function hashNoise(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function polyPath(g, pts) {
    if (!pts.length) return;
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
    g.closePath();
  }

  function strokeWorldLine(g, x0, z0, x1, z1, steps, y) {
    const n = steps || 1;
    const yy = y || 0;
    g.beginPath();
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      const p = projectWorld(x0 + (x1 - x0) * f, yy, z0 + (z1 - z0) * f);
      if (i === 0) g.moveTo(p.x, p.y);
      else g.lineTo(p.x, p.y);
    }
    g.stroke();
  }

  function worldCirclePath(g, cx, cz, r, segs, y, startAng, endAng) {
    const n = segs || 36;
    const yy = y || 0;
    const a0 = startAng !== undefined ? startAng : 0;
    const a1 = endAng !== undefined ? endAng : Math.PI * 2;
    g.beginPath();
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * (i / n);
      const p = projectWorld(cx + Math.cos(a) * r, yy, cz + Math.sin(a) * r);
      if (i === 0) g.moveTo(p.x, p.y);
      else g.lineTo(p.x, p.y);
    }
    if (startAng === undefined) g.closePath();
  }

  // ---------- 3D Handcrafted Board Surface Cache ----------
  function ensureBoardCache() {
    const arena = Engine.getArena(match.arenaId);
    const key = `${arena.id}:${match.x2Pocket}:${flipView ? 1 : 0}:${prefs.view3D ? '3d' : '2d'}`;
    if (boardCache && boardCacheKey === key) return boardCache;

    boardCacheKey = key;
    if (!boardCache) {
      boardCache = document.createElement('canvas');
      boardCache.width = CANVAS_SIZE;
      boardCache.height = CANVAS_SIZE;
    }
    const g = boardCache.getContext('2d');
    g.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    const H = Engine.BOARD_HALF;
    const FW = 0.78;
    const O = H + FW;
    const railH = prefs.view3D ? 0.56 : 0;
    const skirtH = prefs.view3D ? -0.65 : 0;

    // 1) Outer table base drop shadow (in 3D mode)
    if (prefs.view3D) {
      g.save();
      const sPts = [
        projectWorld(-O - 0.15, skirtH - 0.12, -O - 0.15),
        projectWorld(O + 0.15, skirtH - 0.12, -O - 0.15),
        projectWorld(O + 0.15, skirtH - 0.12, O + 0.15),
        projectWorld(-O - 0.15, skirtH - 0.12, O + 0.15)
      ];
      polyPath(g, sPts);
      g.fillStyle = 'rgba(0, 0, 0, 0.55)';
      g.filter = 'blur(12px)';
      g.fill();
      g.restore();

      // Front outer mahogany skirt wall
      const fSkirt = [
        projectWorld(-O, railH, O),
        projectWorld(O, railH, O),
        projectWorld(O, skirtH, O),
        projectWorld(-O, skirtH, O)
      ];
      polyPath(g, fSkirt);
      const sg = g.createLinearGradient(0, fSkirt[0].y, 0, fSkirt[2].y);
      sg.addColorStop(0, arena.frameMid);
      sg.addColorStop(0.45, arena.frameOuter);
      sg.addColorStop(1, '#120804');
      g.fillStyle = sg;
      g.fill();
    }

    // 2) Playfield wooden deck quad (y = 0)
    const deckPts = [
      projectWorld(-H, 0, -H),
      projectWorld(H, 0, -H),
      projectWorld(H, 0, H),
      projectWorld(-H, 0, H)
    ];
    g.save();
    polyPath(g, deckPts);
    g.clip();

    const pTop = projectWorld(0, 0, -H);
    const pBot = projectWorld(0, 0, H);
    const deckGrad = g.createLinearGradient(pTop.x, pTop.y, pBot.x, pBot.y);
    deckGrad.addColorStop(0, arena.deckDark);
    deckGrad.addColorStop(0.35, arena.deckLight);
    deckGrad.addColorStop(0.75, arena.deckLight);
    deckGrad.addColorStop(1, arena.deckDark);
    g.fillStyle = deckGrad;
    g.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    // Subtle woodgrain lines projected on deck
    g.save();
    g.globalAlpha = 0.065;
    g.strokeStyle = arena.frameOuter;
    for (let i = 0; i < 68; i++) {
      const z = -H + (i / 68) * (H * 2);
      g.lineWidth = 0.9 + hashNoise(i) * 1.1;
      strokeWorldLine(g, -H, z, H, z + (hashNoise(i + 17) - 0.5) * 0.14, 4, 0);
    }
    g.restore();

    // Diagonal overhead sunlit gloss sheen (matches reference photos!)
    g.save();
    const sheen = g.createLinearGradient(120, 120, 780, 780);
    sheen.addColorStop(0, 'rgba(255, 252, 240, 0.0)');
    sheen.addColorStop(0.32, 'rgba(255, 252, 240, 0.18)');
    sheen.addColorStop(0.45, 'rgba(255, 252, 240, 0.05)');
    sheen.addColorStop(0.68, 'rgba(255, 252, 240, 0.14)');
    sheen.addColorStop(1, 'rgba(255, 252, 240, 0.0)');
    g.fillStyle = sheen;
    g.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    const spotC = projectWorld(0, 0, -0.35);
    const spotG = g.createRadialGradient(spotC.x, spotC.y, 40, spotC.x, spotC.y, 420);
    spotG.addColorStop(0, 'rgba(255, 248, 224, 0.16)');
    spotG.addColorStop(0.55, 'rgba(255, 240, 200, 0.04)');
    spotG.addColorStop(1, 'rgba(18, 8, 3, 0.22)');
    g.fillStyle = spotG;
    g.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    g.restore();

    // Traditional Carrom Markings projected onto the 3D deck
    drawBoardMarkingsProjected(g, arena);

    // 4 Corner Pockets with 3D depth, woven net crosshatch & glowing x2/x1 halos
    const x1Pocket = match.x2Pocket >= 0 ? (match.x2Pocket + 3) % 4 : -1;
    for (let pi = 0; pi < 4; pi++) {
      const pk = Engine.POCKETS[pi];
      const pr = Engine.POCKET_RADIUS;
      const isX2 = pi === match.x2Pocket;
      const isX1 = pi === x1Pocket;

      // Glowing golden halo around bonus pockets (like photo 1!)
      if (isX2 || isX1) {
        g.save();
        const pc = projectWorld(pk.x, 0, pk.z);
        const haloR = pr * pc.scale * 1.9;
        const hg = g.createRadialGradient(pc.x, pc.y, pr * pc.scale * 0.4, pc.x, pc.y, haloR);
        hg.addColorStop(0, isX2 ? 'rgba(255, 215, 95, 0.65)' : 'rgba(255, 200, 110, 0.42)');
        hg.addColorStop(1, 'rgba(255, 200, 90, 0)');
        g.fillStyle = hg;
        g.beginPath();
        g.arc(pc.x, pc.y, haloR, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }

      // Recessed pocket rim & void
      worldCirclePath(g, pk.x, pk.z, pr + 0.05, 32, 0);
      g.fillStyle = 'rgba(20, 10, 4, 0.45)';
      g.fill();

      worldCirclePath(g, pk.x, pk.z, pr, 32, 0);
      g.save();
      g.clip();
      const pcc = projectWorld(pk.x, 0, pk.z);
      const pRadPx = pr * pcc.scale;
      const pGrad = g.createRadialGradient(pcc.x - 4, pcc.y + 4, 2, pcc.x, pcc.y, pRadPx);
      pGrad.addColorStop(0, '#040201');
      pGrad.addColorStop(0.6, arena.pocketColor);
      pGrad.addColorStop(1, '#4c2d1b');
      g.fillStyle = pGrad;
      g.fillRect(pcc.x - pRadPx - 8, pcc.y - pRadPx - 8, pRadPx * 2 + 16, pRadPx * 2 + 16);

      // Subtle woven-net crosshatch inside corner pocket (like photo 2!)
      g.strokeStyle = 'rgba(185, 145, 95, 0.25)';
      g.lineWidth = 1;
      for (let k = -4; k <= 4; k++) {
        g.beginPath();
        g.moveTo(pcc.x + k * 7 - 20, pcc.y - 20);
        g.lineTo(pcc.x + k * 7 + 20, pcc.y + 20);
        g.moveTo(pcc.x + k * 7 + 20, pcc.y - 20);
        g.lineTo(pcc.x + k * 7 - 20, pcc.y + 20);
        g.stroke();
      }
      g.restore();

      if (isX2 || isX1) {
        worldCirclePath(g, pk.x, pk.z, pr + 0.08, 32, 0);
        g.strokeStyle = isX2 ? '#ffd972' : '#e0b868';
        g.lineWidth = isX2 ? 3.5 : 2;
        g.stroke();

        // Small glowing corner pill badge
        const dirX = -Math.sign(pk.x);
        const dirZ = -Math.sign(pk.z);
        const bp = projectWorld(pk.x + dirX * 0.72, 0.02, pk.z + dirZ * 0.72);
        g.save();
        g.fillStyle = isX2 ? '#f5c249' : '#c99f54';
        g.strokeStyle = '#3b2108';
        g.lineWidth = 1.6;
        g.beginPath();
        g.ellipse(bp.x, bp.y, 17, 11, 0, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.fillStyle = '#291506';
        g.font = 'bold 12px -apple-system, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(isX2 ? 'x2' : 'x1', bp.x, bp.y + 0.5);
        g.restore();
      }
    }

    // Inner deck ambient shadow from raised 3D cushions
    const shW = 0.28;
    const drawInnerShade = (pts, gx0, gy0, gx1, gy1) => {
      const grad = g.createLinearGradient(gx0, gy0, gx1, gy1);
      grad.addColorStop(0, 'rgba(18, 9, 4, 0.44)');
      grad.addColorStop(1, 'rgba(18, 9, 4, 0)');
      polyPath(g, pts);
      g.fillStyle = grad;
      g.fill();
    };
    const topL = projectWorld(-H, 0, -H), topR = projectWorld(H, 0, -H);
    const botL = projectWorld(-H, 0, H), botR = projectWorld(H, 0, H);
    drawInnerShade([topL, topR, projectWorld(H, 0, -H + shW), projectWorld(-H, 0, -H + shW)], topL.x, topL.y, topL.x, projectWorld(0, 0, -H + shW).y);
    drawInnerShade([topL, botL, projectWorld(-H + shW, 0, H), projectWorld(-H + shW, 0, -H)], topL.x, topL.y, projectWorld(-H + shW, 0, 0).x, topL.y);
    drawInnerShade([topR, botR, projectWorld(H - shW, 0, H), projectWorld(H - shW, 0, -H)], topR.x, topR.y, projectWorld(H - shW, 0, 0).x, topR.y);
    g.restore();

    // 3) 3D Inner Cushion Walls (Back, Left, Right)
    if (prefs.view3D) {
      const drawWall = (pts, c0, c1) => {
        polyPath(g, pts);
        const wg = g.createLinearGradient(pts[0].x, pts[0].y, pts[2].x, pts[2].y);
        wg.addColorStop(0, c0);
        wg.addColorStop(1, c1);
        g.fillStyle = wg;
        g.fill();
      };
      drawWall([
        projectWorld(-H, railH, -H), projectWorld(H, railH, -H),
        projectWorld(H, 0, -H), projectWorld(-H, 0, -H)
      ], arena.frameMid, '#1b0d07');
      drawWall([
        projectWorld(-H, railH, -H), projectWorld(-H, railH, H),
        projectWorld(-H, 0, H), projectWorld(-H, 0, -H)
      ], arena.frameOuter, '#180c06');
      drawWall([
        projectWorld(H, railH, -H), projectWorld(H, railH, H),
        projectWorld(H, 0, H), projectWorld(H, 0, -H)
      ], arena.frameMid, '#221008');
    }

    // 4) Top Mitered Rosewood/Teak Frame Rails (y = railH)
    const drawRail = (pts, c0, c1) => {
      polyPath(g, pts);
      const rg = g.createLinearGradient(pts[0].x, pts[0].y, pts[2].x, pts[2].y);
      rg.addColorStop(0, c0);
      rg.addColorStop(1, c1);
      g.fillStyle = rg;
      g.fill();
      g.strokeStyle = 'rgba(20, 9, 4, 0.55)';
      g.lineWidth = 1.6;
      g.stroke();
    };
    drawRail([
      projectWorld(-O, railH, -O), projectWorld(O, railH, -O),
      projectWorld(H, railH, -H), projectWorld(-H, railH, -H)
    ], arena.frameMid, arena.frameOuter);
    drawRail([
      projectWorld(-O, railH, O), projectWorld(O, railH, O),
      projectWorld(H, railH, H), projectWorld(-H, railH, H)
    ], arena.frameMid, arena.frameInner);
    drawRail([
      projectWorld(-O, railH, -O), projectWorld(-H, railH, -H),
      projectWorld(-H, railH, H), projectWorld(-O, railH, O)
    ], arena.frameMid, arena.frameOuter);
    drawRail([
      projectWorld(O, railH, -O), projectWorld(H, railH, -H),
      projectWorld(H, railH, H), projectWorld(O, railH, O)
    ], arena.frameOuter, arena.frameInner);

    // Subtle brass bevel trim around the inner opening of the frame
    g.strokeStyle = 'rgba(240, 200, 118, 0.52)';
    g.lineWidth = 2;
    const innerTopPts = [
      projectWorld(-H, railH, -H), projectWorld(H, railH, -H),
      projectWorld(H, railH, H), projectWorld(-H, railH, H)
    ];
    polyPath(g, innerTopPts);
    g.stroke();

    // Carrom King 3D glossy corner bumpers wrapping outer corners
    const bl = 1.42;
    const bw = 0.24;
    const bumperCol = arena.bumperColor || arena.brassColor;
    const drawCornerBrass = (sx, sz) => {
      if (prefs.view3D && sz > 0) {
        const bSkirt = [
          projectWorld(sx * (O + 0.04), railH + 0.02, sz * (O + 0.04)),
          projectWorld(sx * (O - bl), railH + 0.02, sz * (O + 0.04)),
          projectWorld(sx * (O - bl), skirtH, sz * (O + 0.04)),
          projectWorld(sx * (O + 0.04), skirtH, sz * (O + 0.04))
        ];
        polyPath(g, bSkirt);
        g.fillStyle = bumperCol;
        g.fill();
        g.fillStyle = 'rgba(0,0,0,0.28)';
        g.fill();
      }
      const pts = [
        projectWorld(sx * (O + 0.04), railH + 0.025, sz * (O + 0.04)),
        projectWorld(sx * (O - bl), railH + 0.025, sz * (O + 0.04)),
        projectWorld(sx * (O - bl), railH + 0.025, sz * (O - bw)),
        projectWorld(sx * (O - bw), railH + 0.025, sz * (O - bw)),
        projectWorld(sx * (O - bw), railH + 0.025, sz * (O - bl)),
        projectWorld(sx * (O + 0.04), railH + 0.025, sz * (O - bl))
      ];
      polyPath(g, pts);
      g.fillStyle = bumperCol;
      g.fill();
      g.strokeStyle = arena.brassColor;
      g.lineWidth = 2;
      g.stroke();

      // Specular bevel highlight strip
      const hiPts = [
        projectWorld(sx * (O - 0.08), railH + 0.032, sz * (O - 0.08)),
        projectWorld(sx * (O - bl + 0.16), railH + 0.032, sz * (O - 0.08)),
        projectWorld(sx * (O - 0.08), railH + 0.032, sz * (O - bl + 0.16))
      ];
      polyPath(g, hiPts);
      g.strokeStyle = 'rgba(255, 250, 230, 0.55)';
      g.lineWidth = 1.6;
      g.stroke();
    };
    drawCornerBrass(-1, -1);
    drawCornerBrass(1, -1);
    drawCornerBrass(1, 1);
    drawCornerBrass(-1, 1);

    return boardCache;
  }

  function drawBoardMarkingsProjected(g, arena) {
    // 4 Diagonal foul arrows pointing to pockets
    for (let i = 0; i < 4; i++) {
      const ang = i * Math.PI * 0.5 + Math.PI * 0.25;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const px = -sa, pz = ca;
      const s = 1.92, e = 3.72;
      g.strokeStyle = arena.lineColor;
      g.lineWidth = 2.2;
      strokeWorldLine(g, ca * s, sa * s, ca * e, sa * e, 4, 0);

      // Arrowhead
      polyPath(g, [
        projectWorld(ca * (e + 0.22), 0, sa * (e + 0.22)),
        projectWorld(ca * (e - 0.08) + px * 0.13, 0, sa * (e - 0.08) + pz * 0.13),
        projectWorld(ca * (e + 0.02), 0, sa * (e + 0.02)),
        projectWorld(ca * (e - 0.08) - px * 0.13, 0, sa * (e - 0.08) - pz * 0.13)
      ]);
      g.fillStyle = arena.lineColor;
      g.fill();

      // Decorative tail arc
      g.strokeStyle = arena.accentColor;
      g.lineWidth = 2;
      worldCirclePath(g, ca * (s + 0.24), sa * (s + 0.24), 0.38, 16, 0, ang + Math.PI * 0.65, ang + Math.PI * 1.35);
      g.stroke();
    }

    // 4 Double Baseline Tracks + Vermilion End Circles (enlarged for 0.47 striker!)
    const blZ = Engine.BASELINE_Z;
    const blX = 2.95;
    const gap = 0.32; // total trackGap = 0.64 world units
    const rotPt = (x, z, k) => {
      if (k === 0) return [x, z];
      if (k === 1) return [-z, x];
      if (k === 2) return [-x, -z];
      return [z, -x];
    };

    for (let k = 0; k < 4; k++) {
      g.strokeStyle = arena.lineColor;
      g.lineWidth = 2.5;
      const [a0x, a0z] = rotPt(-blX, blZ + gap, k);
      const [a1x, a1z] = rotPt(blX, blZ + gap, k);
      strokeWorldLine(g, a0x, a0z, a1x, a1z, 4, 0);

      g.lineWidth = 1.6;
      const [b0x, b0z] = rotPt(-blX, blZ - gap, k);
      const [b1x, b1z] = rotPt(blX, blZ - gap, k);
      strokeWorldLine(g, b0x, b0z, b1x, b1z, 4, 0);

      for (const side of [-blX, blX]) {
        const [ex, ez] = rotPt(side, blZ, k);
        worldCirclePath(g, ex, ez, gap, 20, 0);
        g.fillStyle = arena.accentColor;
        g.fill();
        g.lineWidth = 2.2;
        g.strokeStyle = arena.lineColor;
        g.stroke();

        worldCirclePath(g, ex, ez, gap * 0.38, 12, 0);
        g.fillStyle = arena.brassColor;
        g.fill();
      }
    }

    // Traditional Center 8-Point Compass Rose (enlarged to 1.48 for bigger coins!)
    const roseOuter = 1.48;
    const roseMid = 0.90;
    const roseInner = 0.38;

    g.strokeStyle = arena.lineColor;
    g.lineWidth = 2.5;
    worldCirclePath(g, 0, 0, roseOuter, 48, 0);
    g.stroke();

    g.strokeStyle = arena.accentColor;
    g.lineWidth = 1.8;
    worldCirclePath(g, 0, 0, roseOuter - 0.11, 48, 0);
    g.stroke();

    // 8 Alternating Crimson/Dark Compass Star Petals (like reference photo 1 & 2!)
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const px = -sa, pz = ca;
      const rTip = i % 2 === 0 ? roseOuter - 0.08 : roseOuter - 0.24;
      polyPath(g, [
        projectWorld(0, 0, 0),
        projectWorld(ca * roseMid * 0.48 + px * 0.16, 0, sa * roseMid * 0.48 + pz * 0.16),
        projectWorld(ca * rTip, 0, sa * rTip),
        projectWorld(ca * roseMid * 0.48 - px * 0.16, 0, sa * roseMid * 0.48 - pz * 0.16)
      ]);
      g.fillStyle = i % 2 === 0 ? arena.accentColor : arena.lineColor;
      g.globalAlpha = i % 2 === 0 ? 0.85 : 0.78;
      g.fill();
      g.globalAlpha = 1;
      g.lineWidth = 1;
      g.strokeStyle = '#24130a';
      g.stroke();
    }

    worldCirclePath(g, 0, 0, roseInner, 28, 0);
    g.fillStyle = arena.accentColor;
    g.fill();
    g.strokeStyle = arena.lineColor;
    g.lineWidth = 2;
    g.stroke();
  }

  // ---------- Chunky Glossy 3D Extruded Coins & Ornate Gold Striker ----------
  function computePieceEllipse(wx, wz, worldR, worldH) {
    const base = projectWorld(wx, 0, wz);
    const top = projectWorld(wx, worldH, wz);
    const rightPt = projectWorld(wx + worldR, worldH, wz);
    const frontPt = projectWorld(wx, worldH, wz + worldR);
    const rxTop = Math.max(4, Math.hypot(rightPt.x - top.x, rightPt.y - top.y));
    const ryTop = Math.max(3, Math.hypot(frontPt.x - top.x, frontPt.y - top.y));
    const rightBase = projectWorld(wx + worldR, 0, wz);
    const frontBase = projectWorld(wx, 0, wz + worldR);
    const rxBase = Math.max(4, Math.hypot(rightBase.x - base.x, rightBase.y - base.y));
    const ryBase = Math.max(3, Math.hypot(frontBase.x - base.x, frontBase.y - base.y));
    return { base, top, rxTop, ryTop, rxBase, ryBase };
  }

  function drawCoin3D(kind, wx, wz, worldR, scaleFactor) {
    const sc = scaleFactor || 1;
    const h = prefs.view3D ? (0.27 * sc) : (0.04 * sc);
    const g = computePieceEllipse(wx, wz, worldR * sc, h);
    const ps = Engine.getPuckSkin ? Engine.getPuckSkin(prefs.puckSkin) : null;

    ctx.save();
    // Ambient contact shadow on board deck
    ctx.beginPath();
    ctx.ellipse(g.base.x + 3 * sc, g.base.y + 4 * sc, g.rxBase * 1.12, g.ryBase * 1.1, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(18, 9, 4, 0.36)';
    ctx.fill();

    // Extruded glossy cylindrical side skirt
    if (prefs.view3D && g.base.y > g.top.y) {
      const sideGrad = ctx.createLinearGradient(g.base.x - g.rxBase, g.base.y, g.base.x + g.rxBase, g.base.y);
      const stops = ps
        ? (kind === 'white' ? ps.whiteSide : (kind === 'black' ? ps.blackSide : ps.queenSide))
        : (kind === 'white'
          ? ['#9a7e57', '#e3ceb0', '#fff9ee', '#c8ac82', '#7a603e']
          : (kind === 'black' ? ['#0a0807', '#4c433e', '#191412', '#594e46', '#090706'] : ['#4c0b09', '#c92e25', '#f05f52', '#991b14', '#3d0806']));
      sideGrad.addColorStop(0, stops[0]);
      sideGrad.addColorStop(0.28, stops[1]);
      sideGrad.addColorStop(0.54, stops[2]);
      sideGrad.addColorStop(0.82, stops[3]);
      sideGrad.addColorStop(1, stops[4]);
      ctx.beginPath();
      ctx.ellipse(g.top.x, g.top.y, g.rxTop, g.ryTop, 0, Math.PI, 0, true);
      ctx.lineTo(g.base.x + g.rxBase, g.base.y);
      ctx.ellipse(g.base.x, g.base.y, g.rxBase, g.ryBase, 0, 0, Math.PI, false);
      ctx.closePath();
      ctx.fillStyle = sideGrad;
      ctx.fill();

      // Subtle turned lathe groove midway down side
      ctx.beginPath();
      const midY = (g.top.y + g.base.y) * 0.5;
      ctx.ellipse(g.base.x, midY, g.rxBase * 0.99, g.ryBase * 0.99, 0, 0, Math.PI, false);
      ctx.strokeStyle = kind === 'white' ? 'rgba(130, 96, 52, 0.35)' : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Top face rim & recessed dish (chunky glossy look!)
    const topGrad = ctx.createRadialGradient(
      g.top.x - g.rxTop * 0.28, g.top.y - g.ryTop * 0.32, g.rxTop * 0.08,
      g.top.x, g.top.y, g.rxTop * 1.05
    );
    const tStops = ps
      ? (kind === 'white' ? ps.whiteTop : (kind === 'black' ? ps.blackTop : ps.queenTop))
      : (kind === 'white'
        ? ['#fffdf7', '#eddac0', '#c5a474']
        : (kind === 'black' ? ['#5a5049', '#26201c', '#120e0b'] : ['#ff6d5d', '#b8241d', '#6f110d']));
    topGrad.addColorStop(0, tStops[0]);
    topGrad.addColorStop(0.62, tStops[1]);
    topGrad.addColorStop(1, tStops[2]);

    ctx.beginPath();
    ctx.ellipse(g.top.x, g.top.y, g.rxTop, g.ryTop, 0, 0, Math.PI * 2);
    ctx.fillStyle = topGrad;
    ctx.fill();

    // Recessed inner bevel rings
    ctx.strokeStyle = ps
      ? (kind === 'white' ? ps.whiteRing : (kind === 'black' ? ps.blackRing : ps.queenRing))
      : (kind === 'white'
        ? 'rgba(155, 118, 68, 0.45)'
        : (kind === 'black' ? 'rgba(218, 194, 152, 0.28)' : 'rgba(255, 214, 130, 0.72)'));
    ctx.lineWidth = Math.max(1.2, g.rxTop * 0.075);
    ctx.beginPath();
    ctx.ellipse(g.top.x, g.top.y, g.rxTop * 0.76, g.ryTop * 0.76, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = Math.max(1, g.rxTop * 0.05);
    ctx.beginPath();
    ctx.ellipse(g.top.x, g.top.y, g.rxTop * 0.46, g.ryTop * 0.46, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Queen golden crown
    if (kind === 'queen') {
      ctx.save();
      ctx.translate(g.top.x, g.top.y);
      ctx.scale(1, g.ryTop / Math.max(1, g.rxTop));
      const s = g.rxTop * 0.36;
      ctx.fillStyle = '#fae090';
      ctx.beginPath();
      ctx.moveTo(-s, s * 0.55);
      ctx.lineTo(-s * 1.15, -s * 0.45);
      ctx.lineTo(-s * 0.4, s * 0.05);
      ctx.lineTo(0, -s * 0.78);
      ctx.lineTo(s * 0.4, s * 0.05);
      ctx.lineTo(s * 1.15, -s * 0.45);
      ctx.lineTo(s, s * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Crisp curved specular glint across top
    ctx.beginPath();
    ctx.ellipse(g.top.x, g.top.y, g.rxTop * 0.85, g.ryTop * 0.85, 0, Math.PI * 1.12, Math.PI * 1.66);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = Math.max(1.2, g.rxTop * 0.07);
    ctx.stroke();

    ctx.restore();
  }

  function drawStriker3D(wx, wz, worldR) {
    const ownerIdx = (match.turn === 0 || match.turn === 1) ? match.turn : 0;
    const ownerSkinId = (players[ownerIdx] && players[ownerIdx].strikerSkin) || prefs.strikerSkin;
    const skin = Engine.getStrikerSkin(ownerSkinId);
    const h = prefs.view3D ? 0.36 : 0.05;
    const g = computePieceEllipse(wx, wz, worldR, h);

    ctx.save();
    // Glowing 4-directional light-red aim ring with crisp directional arrows on board deck
    if (match.phase === 'aim' && canLocalControl()) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.005);
      const streak = match.streaks ? (match.streaks[match.turn] || 0) : 0;
      const isHot = powerArmed || streak >= 2;
      const ringCol = isHot
        ? `rgba(255, 107, 99, ${0.72 + pulse * 0.25})`
        : `rgba(255, 138, 128, ${0.68 + pulse * 0.28})`;

      worldCirclePath(g_ctx(), wx, wz, worldR * 1.54 + pulse * 0.05, 42, 0.01);
      ctx.strokeStyle = ringCol;
      ctx.lineWidth = isHot ? 4.2 : 3.2;
      ctx.stroke();

      // 4 Light-red directional arrows (forward arrow toward board center is emphasized)
      const forwardIdx = wz >= 0 ? 3 : 1;
      for (let i = 0; i < 4; i++) {
        const isForward = i === forwardIdx;
        const a = i * Math.PI * 0.5;
        const ca = Math.cos(a), sa = Math.sin(a);
        const px = -sa, pz = ca;
        const tipR = (isForward ? worldR * 2.08 : worldR * 1.88) + pulse * 0.06;
        const baseR = worldR * 1.60 + pulse * 0.05;
        const halfW = isForward ? 0.145 : 0.115;
        polyPath(ctx, [
          projectWorld(wx + ca * tipR, 0.02, wz + sa * tipR),
          projectWorld(wx + ca * baseR + px * halfW, 0.02, wz + sa * baseR + pz * halfW),
          projectWorld(wx + ca * baseR - px * halfW, 0.02, wz + sa * baseR - pz * halfW)
        ]);
        ctx.fillStyle = isHot ? '#ff6b63' : '#ff8a80';
        ctx.fill();
        ctx.strokeStyle = 'rgba(130, 22, 18, 0.88)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }

    // Soft contact shadow
    ctx.beginPath();
    ctx.ellipse(g.base.x + 4, g.base.y + 5, g.rxBase * 1.15, g.ryBase * 1.14, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 7, 3, 0.44)';
    ctx.fill();

    // Thick gleaming solid-gold cylindrical side skirt!
    if (prefs.view3D && g.base.y > g.top.y) {
      const sideGrad = ctx.createLinearGradient(g.base.x - g.rxBase, g.base.y, g.base.x + g.rxBase, g.base.y);
      sideGrad.addColorStop(0, '#6a440d');
      sideGrad.addColorStop(0.22, '#f0c869');
      sideGrad.addColorStop(0.38, '#fff4cf');
      sideGrad.addColorStop(0.62, '#c78c28');
      sideGrad.addColorStop(0.86, '#fae08f');
      sideGrad.addColorStop(1, '#5d3b0b');
      ctx.beginPath();
      ctx.ellipse(g.top.x, g.top.y, g.rxTop, g.ryTop, 0, Math.PI, 0, true);
      ctx.lineTo(g.base.x + g.rxBase, g.base.y);
      ctx.ellipse(g.base.x, g.base.y, g.rxBase, g.ryBase, 0, 0, Math.PI, false);
      ctx.closePath();
      ctx.fillStyle = sideGrad;
      ctx.fill();
    }

    // Top ornate inlay face (gold filigree + ivory/skin body + raised gold center dome)
    const tg = ctx.createRadialGradient(g.top.x - g.rxTop * 0.25, g.top.y - g.ryTop * 0.28, 3, g.top.x, g.top.y, g.rxTop);
    tg.addColorStop(0, skin.shine);
    tg.addColorStop(0.7, skin.body);
    tg.addColorStop(1, skin.rim);
    ctx.beginPath();
    ctx.ellipse(g.top.x, g.top.y, g.rxTop, g.ryTop, 0, 0, Math.PI * 2);
    ctx.fillStyle = tg;
    ctx.fill();

    // Outer solid-gold lip
    ctx.strokeStyle = '#d49d35';
    ctx.lineWidth = Math.max(2.5, g.rxTop * 0.13);
    ctx.beginPath();
    ctx.ellipse(g.top.x, g.top.y, g.rxTop * 0.89, g.ryTop * 0.89, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Engraved dotted floral filigree band
    const ratio = g.ryTop / Math.max(1, g.rxTop);
    ctx.save();
    ctx.translate(g.top.x, g.top.y);
    ctx.scale(1, ratio);
    ctx.strokeStyle = skin.ring;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(0, 0, g.rxTop * 0.67, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Ornate 8-point filigree star
    ctx.fillStyle = skin.rim;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const ang = (i * Math.PI) / 8;
      const rad = i % 2 === 0 ? g.rxTop * 0.48 : g.rxTop * 0.24;
      if (i === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
      else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
    }
    ctx.closePath();
    ctx.fill();

    // Raised brushed-gold center dome
    const dg = ctx.createRadialGradient(-g.rxTop * 0.08, -g.rxTop * 0.08, 1, 0, 0, g.rxTop * 0.24);
    dg.addColorStop(0, '#fff7dc');
    dg.addColorStop(0.55, '#e2b14b');
    dg.addColorStop(1, '#8c5e14');
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.arc(0, 0, g.rxTop * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Overhead glossy glint
    ctx.beginPath();
    ctx.ellipse(g.top.x, g.top.y, g.rxTop * 0.85, g.ryTop * 0.85, 0, Math.PI * 1.1, Math.PI * 1.68);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = Math.max(1.4, g.rxTop * 0.07);
    ctx.stroke();

    ctx.restore();
  }

  function g_ctx() { return ctx; }

  // ---------- 3D Aim Guides, Bank Reflection & Power Gauge ----------
  function updatePowerGauge(pow) {
    const p = Math.max(0, Math.min(1, pow || 0));
    const fill = $('powerGaugeFill');
    const pct = $('powerGaugePct');
    if (fill) fill.style.height = `${Math.round(p * 100)}%`;
    if (pct) pct.textContent = `${Math.round(p * 100)}%`;
  }

  function drawAimOverlay3D(sx, sz, dx, dz, power, isRemote) {
    if (!match.striker || power < 0.03) return;
    const preview = Engine.computeAimPreview(match, sx, sz, dx, dz, prefs.bankAim);
    const arrowColor = powerArmed ? '#ff6b63' : '#ff8a80';
    const ringColor = powerArmed ? '#ff6b63' : (power > 0.78 ? '#ff5c54' : '#ff8a80');
    const sTop = projectWorld(sx, 0.04, sz);

    ctx.save();
    // Slingshot pull-back cord behind striker (light-red accent)
    const pullLen = 0.45 + power * 1.55;
    const back = projectWorld(sx - dx * pullLen, 0.04, sz - dz * pullLen);
    ctx.strokeStyle = isRemote ? 'rgba(255, 138, 128, 0.48)' : ringColor;
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sTop.x, sTop.y);
    ctx.lineTo(back.x, back.y);
    ctx.stroke();

    ctx.fillStyle = ringColor;
    ctx.beginPath();
    ctx.arc(back.x, back.y, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffe5e2';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Prominent light-red forward directional aim arrow extending from striker
    const arrowLen = 1.05 + power * 1.35;
    const fTip = projectWorld(sx + dx * arrowLen, 0.05, sz + dz * arrowLen);
    const fStart = projectWorld(sx + dx * (match.striker.r * 0.92), 0.05, sz + dz * (match.striker.r * 0.92));
    ctx.strokeStyle = isRemote ? 'rgba(255, 138, 128, 0.55)' : arrowColor;
    ctx.lineWidth = isRemote ? 3.5 : 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(fStart.x, fStart.y);
    ctx.lineTo(fTip.x, fTip.y);
    ctx.stroke();

    const fAng = Math.atan2(fTip.y - fStart.y, fTip.x - fStart.x);
    ctx.fillStyle = isRemote ? 'rgba(255, 138, 128, 0.6)' : arrowColor;
    ctx.strokeStyle = 'rgba(130, 22, 18, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(fTip.x, fTip.y);
    ctx.lineTo(fTip.x - Math.cos(fAng - 0.48) * 16, fTip.y - Math.sin(fAng - 0.48) * 16);
    ctx.lineTo(fTip.x - Math.cos(fAng + 0.48) * 16, fTip.y - Math.sin(fAng + 0.48) * 16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (preview) {
      const hPos = projectWorld(preview.hitX, 0.04, preview.hitZ);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.setLineDash([2, 13]);
      ctx.lineWidth = isRemote ? 3.2 : 5.2;
      ctx.strokeStyle = 'rgba(40, 18, 12, 0.35)';
      ctx.beginPath();
      ctx.moveTo(fTip.x, fTip.y);
      ctx.lineTo(hPos.x, hPos.y);
      ctx.stroke();

      ctx.lineWidth = isRemote ? 2.4 : 4;
      ctx.strokeStyle = isRemote ? 'rgba(255, 245, 238, 0.65)' : 'rgba(255, 255, 255, 0.96)';
      ctx.beginPath();
      ctx.moveTo(fTip.x, fTip.y);
      ctx.lineTo(hPos.x, hPos.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Target crosshair ring (light red)
      worldCirclePath(ctx, preview.hitX, preview.hitZ, match.striker.r, 28, 0.03);
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 2.8;
      ctx.stroke();

      // Coin deflection guide arrow (light red)
      if (preview.hitKind === 'piece' && preview.targetX !== null) {
        const tPos = projectWorld(preview.targetX, 0.05, preview.targetZ);
        const defEnd = projectWorld(
          preview.targetX + preview.deflectDx * (1.2 + power * 1.4),
          0.05,
          preview.targetZ + preview.deflectDz * (1.2 + power * 1.4)
        );
        ctx.strokeStyle = '#ff948a';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(tPos.x, tPos.y);
        ctx.lineTo(defEnd.x, defEnd.y);
        ctx.stroke();

        const ang = Math.atan2(defEnd.y - tPos.y, defEnd.x - tPos.x);
        ctx.fillStyle = '#ff8a80';
        ctx.beginPath();
        ctx.moveTo(defEnd.x, defEnd.y);
        ctx.lineTo(defEnd.x - Math.cos(ang - 0.45) * 13, defEnd.y - Math.sin(ang - 0.45) * 13);
        ctx.lineTo(defEnd.x - Math.cos(ang + 0.45) * 13, defEnd.y - Math.sin(ang + 0.45) * 13);
        ctx.closePath();
        ctx.fill();
      }

      // 2nd-segment Bank Reflection preview off wooden rail (soft coral light red)
      if (prefs.bankAim && preview.hitKind === 'wall' && preview.bankHitX !== undefined) {
        const bhPos = projectWorld(preview.bankHitX, 0.04, preview.bankHitZ);
        ctx.setLineDash([6, 7]);
        ctx.strokeStyle = 'rgba(255, 158, 148, 0.90)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(hPos.x, hPos.y);
        ctx.lineTo(bhPos.x, bhPos.y);
        ctx.stroke();
        ctx.setLineDash([]);

        worldCirclePath(ctx, preview.bankHitX, preview.bankHitZ, match.striker.r * 0.82, 20, 0.03);
        ctx.strokeStyle = 'rgba(255, 158, 148, 0.78)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  function spawnDust(wx, wz, count, color) {
    const pos = projectWorld(wx, 0.1, wz);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 28 + Math.random() * 82;
      particles.push({
        x: pos.x, y: pos.y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
        life: 0.35 + Math.random() * 0.25, maxLife: 0.6, r: 2 + Math.random() * 3.5,
        color: color || 'rgba(255, 248, 224, 0.88)'
      });
    }
  }

  function spawnFloatText(wx, wz, text, color) {
    const pos = projectWorld(wx, 0.4, wz);
    floatTexts.push({ x: pos.x, y: pos.y, text, color: color || '#ffe082', life: 1.3, maxLife: 1.3 });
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
            spawnDust(h.x, h.z, 4, 'rgba(255, 246, 220, 0.78)');
            haptic(12);
          }
        } else {
          AudioFX.playWall(h.impulse);
        }
      }
      if (maxImp > 12) {
        shakeTime = 0.15;
        shakeMag = Math.min(7, maxImp * 0.32);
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
        dropAnims.push({ kind: pk.kind, x: pk.x, z: pk.z, life: 0.34, maxLife: 0.34 });
        spawnDust(pk.x, pk.z, isQ ? 16 : 9, isQ ? 'rgba(255, 214, 96, 0.92)' : 'rgba(246, 232, 198, 0.85)');
        if (isFoul) spawnFloatText(pk.x, pk.z, 'FOUL -20', '#ff7060');
        else if (isQ) spawnFloatText(pk.x, pk.z, pk.x2 ? 'QUEEN 2×!' : 'QUEEN!', '#ffdb78');
        else {
          const pts = pk.kind === 'white' ? 20 : (match.ruleMode === 'freestyle' ? 10 : 20);
          spawnFloatText(pk.x, pk.z, pk.x2 ? `2× +${pts * 2}` : `+${pts}`, pk.x2 ? '#ffe082' : '#fff4dc');
        }
      }
    }
  }

  // ---------- Main 3D Render Loop ----------
  function renderFrame(dt) {
    // Match clock & individual per-player shot timer
    if ((mode === 'ai' || mode === 'local') && localClockArmed && !localPaused && match.phase !== 'gameover') {
      if (durationSec > 0 && matchTimeLeft > 0) {
        matchClockAcc += dt;
        if (matchClockAcc >= 1) {
          matchClockAcc -= 1;
          matchTimeLeft = Math.max(0, matchTimeLeft - 1);
          updateTurnTimerUI();
          if (matchTimeLeft <= 0 && match.phase !== 'simulating') {
            finishLocalTimedMatch();
          }
        }
      }
      if (match.phase === 'aim' && shotTimes[match.turn] > 0) {
        turnTimerAcc += dt;
        if (turnTimerAcc >= 1) {
          turnTimerAcc -= 1;
          turnTimerSec = Math.max(0, turnTimerSec - 1);
          if (turnTimerSec > 0 && turnTimerSec <= 3) AudioFX.playSlideTick();
          if (turnTimerSec <= 0) {
            const timedOut = match.turn;
            const limit = shotTimes[timedOut];
            const tRes = match.skipTurnTimeout();
            if (tRes.ok) {
              turnTimerSec = shotTimes[match.turn] || 0;
              turnTimerAcc = 0;
              lockedAim = null;
              draggingAim = false;
              aiSlideAnim = null;
              if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
              showToast(`⏱️ Time's up (${limit}s)! Turn skipped`);
              haptic(35);
              updateHUD();
              if (mode === 'ai' && match.turn === 1) scheduleAITurn();
            }
          } else {
            updateTurnTimerUI();
          }
        }
      }
    } else if (mode === 'online' || mode === 'spectator') {
      // Server sends authoritative CLOCK_SYNC every 1s; keep HUD smooth
      if (match.phase === 'aim' && !waitingForFriend && shotTimes[match.turn] > 0) {
        turnTimerAcc += dt;
        if (turnTimerAcc >= 1) {
          turnTimerAcc -= 1;
          turnTimerSec = Math.max(0, turnTimerSec - 1);
          if (turnTimerSec > 0 && turnTimerSec <= 3) AudioFX.playSlideTick();
          updateTurnTimerUI();
        }
      }
    }

    // Advance particles / drops / floats
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      pt.vx *= 0.92; pt.vy *= 0.92; pt.life -= dt;
      if (pt.life <= 0) particles.splice(i, 1);
    }
    for (let i = dropAnims.length - 1; i >= 0; i--) {
      dropAnims[i].life -= dt;
      if (dropAnims[i].life <= 0) dropAnims.splice(i, 1);
    }
    for (let i = floatTexts.length - 1; i >= 0; i--) {
      floatTexts[i].y -= 34 * dt; floatTexts[i].life -= dt;
      if (floatTexts[i].life <= 0) floatTexts.splice(i, 1);
    }

    // Local physics simulation
    if ((mode === 'ai' || mode === 'local' || mode === 'challenge' || mode === 'practice') && match.phase === 'simulating') {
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

    // Record speed trails for fast pieces
    if (match.phase === 'simulating') {
      for (let i = 0; i < match.pieces.length; i++) {
        const p = match.pieces[i];
        if (p.state !== 'active') continue;
        const spd = Math.hypot(p.vx || 0, p.vz || 0);
        if (spd > 3.2) {
          let arr = trails.get(p.id);
          if (!arr) { arr = []; trails.set(p.id, arr); }
          arr.push({ x: p.x, z: p.z, kind: p.kind, boost: shotWasBoost && p.kind === 'striker' });
          if (arr.length > 8) arr.shift();
        }
      }
    } else if (trails.size > 0) {
      trails.clear();
    }

    // AI slide telegraph
    if (aiSlideAnim) {
      aiSlideAnim.elapsed += dt;
      const t = Math.min(1, aiSlideAnim.elapsed / aiSlideAnim.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      match.striker.x = aiSlideAnim.startX + (aiSlideAnim.targetX - aiSlideAnim.startX) * ease;
      if (t >= 1) {
        const shot = aiSlideAnim.shot;
        aiSlideAnim = null; remoteAim = null;
        if (match.phase === 'aim' && match.turn === 1) {
          shotWasBoost = false;
          if (match.strike(1, shot.dx, shot.dz, shot.power, shot.sx, false).ok) AudioFX.playClack(shot.power * 16);
        }
      } else if (t > 0.45) {
        remoteAim = {
          seat: 1, dx: aiSlideAnim.shot.dx, dz: aiSlideAnim.shot.dz,
          power: aiSlideAnim.shot.power * Math.min(1, (t - 0.45) / 0.45), aiming: true
        };
      }
    }

    // Update live power meter
    if (draggingAim) updatePowerGauge(aimPower);
    else if (lockedAim && canLocalControl()) updatePowerGauge(lockedAim.power);
    else if (remoteAim && remoteAim.aiming) updatePowerGauge(remoteAim.power);
    else updatePowerGauge(0);

    // Draw frame
    ctx.save();
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    if (shakeTime > 0) {
      shakeTime = Math.max(0, shakeTime - dt);
      const mg = shakeMag * (shakeTime / 0.15);
      ctx.translate((Math.random() - 0.5) * mg * 2, (Math.random() - 0.5) * mg * 2);
    }

    ctx.drawImage(ensureBoardCache(), 0, 0);

    // Motion trails on deck
    trails.forEach((pts) => {
      for (let i = 0; i < pts.length; i++) {
        const t = pts[i];
        const frac = (i + 1) / pts.length;
        const proj = projectWorld(t.x, 0.08, t.z);
        ctx.save();
        ctx.globalAlpha = frac * (t.boost ? 0.48 : 0.24);
        ctx.fillStyle = t.boost ? '#ffb03a' : (t.kind === 'queen' ? '#ff6a56' : '#fff0c8');
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, (t.kind === 'striker' ? 16 : 10) * frac, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    });

    // Pocket drop shrink animations
    for (let i = 0; i < dropAnims.length; i++) {
      const da = dropAnims[i];
      const frac = Math.max(0, da.life / da.maxLife);
      ctx.save();
      ctx.globalAlpha = frac;
      drawCoin3D(da.kind === 'striker' ? 'white' : da.kind, da.x, da.z, Engine.COIN_RADIUS, 0.35 + frac * 0.65);
      ctx.restore();
    }

    // Highlight pending Queen indicator
    if (match.queenState === 'pending_cover') {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.006);
      worldCirclePath(ctx, 0, 0, 0.72 + pulse * 0.18, 32, 0.02);
      ctx.strokeStyle = `rgba(255, 108, 86, ${0.45 + pulse * 0.4})`;
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Aim trajectory guides
    if (draggingAim && canLocalControl() && match.striker && match.striker.state === 'active') {
      drawAimOverlay3D(match.striker.x, match.striker.z, aimDx, aimDz, aimPower, false);
    } else if (lockedAim && canLocalControl() && match.striker && match.striker.state === 'active') {
      drawAimOverlay3D(match.striker.x, match.striker.z, lockedAim.dx, lockedAim.dz, lockedAim.power, false);
    } else if (remoteAim && remoteAim.aiming && match.phase === 'aim' && match.striker && match.striker.state === 'active') {
      drawAimOverlay3D(match.striker.x, match.striker.z, remoteAim.dx, remoteAim.dz, remoteAim.power, true);
    }

    // Depth-sorted 3D pieces (far to near!)
    const active = [];
    for (let i = 0; i < match.pieces.length; i++) {
      const p = match.pieces[i];
      if (p.state !== 'active') continue;
      active.push({ p, depth: projectWorld(p.x, 0, p.z).depth });
    }
    active.sort((a, b) => b.depth - a.depth);
    for (let i = 0; i < active.length; i++) {
      const p = active[i].p;
      if (p.kind === 'striker') drawStriker3D(p.x, p.z, p.r);
      else drawCoin3D(p.kind, p.x, p.z, p.r, 1);
    }

    // Dust puffs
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

    // Floating score callouts
    for (let i = 0; i < floatTexts.length; i++) {
      const ft = floatTexts[i];
      ctx.save();
      ctx.globalAlpha = Math.min(1, ft.life / (ft.maxLife * 0.45));
      ctx.font = 'bold 24px Palatino Linotype, Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(20, 10, 5, 0.9)';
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

  // ---------- Pointer Aiming, Both-Side Baseline Drag & STRIKE! ----------
  function applyStrikerSlideFromUI(rawSliderVal, playTick) {
    if (!canLocalControl()) return;
    match.setStrikerX(match.turn, flipView ? -rawSliderVal : rawSliderVal);
    if (match.striker) {
      const uiVal = String(flipView ? -match.striker.x : match.striker.x);
      if (strikerSlider) strikerSlider.value = uiVal;
      if (strikerSliderTop) strikerSliderTop.value = uiVal;
    }
    if (playTick) AudioFX.playSlideTick();
    if (mode === 'online' && wsOpen && match.striker) {
      const now = performance.now();
      if (now - lastSlideSend > 40) {
        lastSlideSend = now;
        wsSend({ type: 'SLIDE', x: match.striker.x });
      }
    }
  }

  function onPointerDown(ev) {
    AudioFX.unlock();
    if (!canLocalControl() || !match.striker || match.striker.state !== 'active') return;
    const cp = pointerToCanvas(ev);
    const sPos = projectWorld(match.striker.x, 0.14, match.striker.z);
    const dStriker = Math.hypot(cp.x - sPos.x, cp.y - sPos.y);
    const wp = cToW(cp.x, cp.y);

    // Practice Mode: place selected Hex coin OR drag any active coin on board
    if (mode === 'practice' && match.phase === 'aim') {
      if (practiceTool && Math.abs(wp.x) < 4.35 && Math.abs(wp.z) < 4.35) {
        const piece = match.pieces.find((p) => p.kind === practiceTool && p.state === 'pocketed');
        if (!piece) {
          showToast(`No more ${practiceTool} coins in tray!`);
        } else {
          piece.state = 'active';
          piece.vx = 0; piece.vz = 0;
          piece.x = Math.max(-4.3, Math.min(4.3, wp.x));
          piece.z = Math.max(-4.3, Math.min(4.3, wp.z));
          AudioFX.playSlideTick();
          haptic(12);
          updatePracticeCounts();
        }
        ev.preventDefault();
        return;
      }
      if (dStriker > 72) {
        let hitCoin = null;
        let bestD = 44;
        for (let i = 0; i < match.pieces.length; i++) {
          const p = match.pieces[i];
          if (p.kind === 'striker' || p.state !== 'active') continue;
          const pp = projectWorld(p.x, 0.12, p.z);
          const dd = Math.hypot(cp.x - pp.x, cp.y - pp.y);
          if (dd < bestD) { bestD = dd; hitCoin = p; }
        }
        if (hitCoin) {
          draggingCoin = hitCoin;
          pointerId = ev.pointerId;
          lockedAim = null;
          canvas.setPointerCapture(ev.pointerId);
          ev.preventDefault();
          return;
        }
      }
    }

    if (dStriker <= 68) {
      draggingAim = true;
      draggingSlide = false;
      pointerId = ev.pointerId;
      aimPower = 0;
      lockedAim = null;
      canvas.setPointerCapture(ev.pointerId);
      updateAimFromPointer(cp);
      ev.preventDefault();
    } else if (Math.abs(wp.z - match.striker.z) <= 0.62 && Math.abs(wp.x) <= Engine.BASELINE_X_LIMIT + 0.45) {
      draggingSlide = true;
      draggingAim = false;
      pointerId = ev.pointerId;
      lockedAim = null;
      canvas.setPointerCapture(ev.pointerId);
      match.setStrikerX(match.turn, wp.x);
      if (match.striker) {
        const uiVal = String(flipView ? -match.striker.x : match.striker.x);
        if (strikerSlider) strikerSlider.value = uiVal;
        if (strikerSliderTop) strikerSliderTop.value = uiVal;
      }
      AudioFX.playSlideTick();
      if (mode === 'online' && wsOpen && match.striker) {
        wsSend({ type: 'SLIDE', x: match.striker.x });
      }
      ev.preventDefault();
    } else if (dStriker <= 132) {
      draggingAim = true;
      draggingSlide = false;
      pointerId = ev.pointerId;
      aimPower = 0;
      lockedAim = null;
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
    if (pullLen < 0.18) { aimPower = 0; return; }
    aimDx = pullX / pullLen;
    aimDz = pullZ / pullLen;
    aimPower = Math.max(0.10, Math.min(1, pullLen / 2.2));
    lockedAim = { dx: aimDx, dz: aimDz, power: aimPower };

    if (mode === 'online' && wsOpen) {
      const now = performance.now();
      if (now - lastAimSend > 60) {
        lastAimSend = now;
        wsSend({ type: 'AIM', dx: aimDx, dz: aimDz, power: aimPower, aiming: true });
      }
    }
  }

  function onPointerMove(ev) {
    if (ev.pointerId !== pointerId) return;
    if (draggingCoin && mode === 'practice') {
      const wp = cToW(pointerToCanvas(ev).x, pointerToCanvas(ev).y);
      draggingCoin.x = Math.max(-4.35, Math.min(4.35, wp.x));
      draggingCoin.z = Math.max(-4.35, Math.min(4.35, wp.z));
      ev.preventDefault();
      return;
    }
    if (draggingSlide && canLocalControl() && match.striker) {
      const wp = cToW(pointerToCanvas(ev).x, pointerToCanvas(ev).y);
      match.setStrikerX(match.turn, wp.x);
      const uiVal = String(flipView ? -match.striker.x : match.striker.x);
      if (strikerSlider) strikerSlider.value = uiVal;
      if (strikerSliderTop) strikerSliderTop.value = uiVal;
      if (mode === 'online' && wsOpen) {
        const now = performance.now();
        if (now - lastSlideSend > 40) {
          lastSlideSend = now;
          wsSend({ type: 'SLIDE', x: match.striker.x });
        }
      }
      ev.preventDefault();
      return;
    }
    if (!draggingAim) return;
    updateAimFromPointer(pointerToCanvas(ev));
    ev.preventDefault();
  }

  function onPointerUp(ev) {
    if (ev.pointerId !== pointerId) return;
    if (draggingCoin) {
      draggingCoin = null;
      try { canvas.releasePointerCapture(ev.pointerId); } catch (_) {}
      return;
    }
    if (draggingSlide) {
      draggingSlide = false;
      try { canvas.releasePointerCapture(ev.pointerId); } catch (_) {}
      return;
    }
    if (!draggingAim) return;
    draggingAim = false;
    try { canvas.releasePointerCapture(ev.pointerId); } catch (_) {}

    if (aimPower >= 0.10 && canLocalControl()) {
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
    // Arm match & individual shot clocks once play starts
    if ((mode === 'ai' || mode === 'local') && !localClockArmed) {
      localClockArmed = true;
    }
    // Save undo snapshot for solo offline modes
    if (mode === 'ai' || mode === 'challenge') {
      undoStack = {
        snapshot: match.getFullSnapshot(),
        powerCharges,
        challenge: match.challenge ? Object.assign({}, match.challenge) : null
      };
    }
    const useBoost = powerArmed && powerCharges > 0;
    shotWasBoost = useBoost;
    if (useBoost) {
      powerCharges = Math.max(0, powerCharges - 1);
      powerArmed = false;
    }
    lockedAim = null;
    const res = match.strike(match.turn, dx, dz, power, sx, useBoost);
    if (res.ok) {
      AudioFX.playClack(power * (useBoost ? 24 : 16));
      if (useBoost) {
        haptic(40);
        showToast('⚡ POWER SHOT!');
      }
      updateHUD();
    } else {
      showToast(res.error || 'Cannot shoot right now');
    }
  }

  strikerSlider.addEventListener('input', () => {
    AudioFX.unlock();
    applyStrikerSlideFromUI(parseFloat(strikerSlider.value), true);
  });
  if (strikerSliderTop) {
    strikerSliderTop.addEventListener('input', () => {
      AudioFX.unlock();
      applyStrikerSlideFromUI(parseFloat(strikerSliderTop.value), true);
    });
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  // ---------- Turn Resolution, Streaks, Rounds & Shot Timers ----------
  function formatClock(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function formatShotSummary(stArr) {
    const a = stArr && stArr[0] ? `${stArr[0]}s` : 'Off';
    const b = stArr && stArr[1] ? `${stArr[1]}s` : 'Off';
    return a === b ? (a === 'Off' ? 'Off' : `${a}/shot`) : `P1 ${a} · P2 ${b}`;
  }

  function updateTurnTimerUI() {
    const el = $('turnTimerPill');
    const t0 = $('timerP0');
    const t1 = $('timerP1');
    const isOfflineIdle = (mode === 'ai' || mode === 'local') && !localClockArmed;

    const showP0 = shotTimes[0] > 0 && mode !== 'challenge' && mode !== 'practice' && !waitingForFriend;
    const showP1 = shotTimes[1] > 0 && mode !== 'challenge' && mode !== 'practice' && !waitingForFriend;
    const RING_CIRC = 132;
    const syncRing = (elId, active, val, limit) => {
      const rEl = $(elId);
      if (!rEl) return;
      if (!active || limit <= 0 || isOfflineIdle) {
        rEl.style.strokeDashoffset = String(active ? 0 : RING_CIRC);
        rEl.classList.remove('urgent');
        return;
      }
      const frac = Math.max(0, Math.min(1, val / Math.max(1, limit)));
      rEl.style.strokeDashoffset = String(RING_CIRC * (1 - frac));
      rEl.classList.toggle('urgent', val <= 3);
    };
    if (t0) {
      t0.classList.toggle('hidden', !showP0);
      const active0 = match.phase === 'aim' && match.turn === 0;
      const val0 = active0 ? Math.max(0, turnTimerSec) : shotTimes[0];
      t0.textContent = `⏱ ${val0}s`;
      t0.classList.toggle('active', active0 && !isOfflineIdle);
      t0.classList.toggle('urgent', active0 && !isOfflineIdle && val0 <= 3);
      syncRing('ringP0', active0 && showP0, val0, shotTimes[0]);
    }
    if (t1) {
      t1.classList.toggle('hidden', !showP1);
      const active1 = match.phase === 'aim' && match.turn === 1;
      const val1 = active1 ? Math.max(0, turnTimerSec) : shotTimes[1];
      t1.textContent = `⏱ ${val1}s`;
      t1.classList.toggle('active', active1 && !isOfflineIdle);
      t1.classList.toggle('urgent', active1 && !isOfflineIdle && val1 <= 3);
      syncRing('ringP1', active1 && showP1, val1, shotTimes[1]);
    }

    const sp = $('hudSeriesPill');
    if (sp) {
      const showSeries = mode !== 'challenge' && mode !== 'practice' && !tournamentActive && (totalBoards > 1 || durationSec > 0);
      sp.classList.toggle('hidden', !showSeries);
      if (showSeries) {
        sp.textContent = totalBoards > 1
          ? `🏆 Round ${boardNum}/${totalBoards} · ${seriesWins[0]}–${seriesWins[1]}`
          : `⏱ ${formatClock(matchTimeLeft)} · Pts ${seriesPoints[0] + (match.points[0] || 0)}–${seriesPoints[1] + (match.points[1] || 0)}`;
      }
    }
    const msRow = $('metaSeriesRow');
    if (msRow) {
      const showMetaS = mode !== 'challenge' && mode !== 'practice' && !tournamentActive && (totalBoards > 1 || durationSec > 0);
      msRow.classList.toggle('hidden', !showMetaS);
      if (showMetaS && $('metaSeries')) {
        $('metaSeries').textContent = totalBoards > 1
          ? `Round ${boardNum}/${totalBoards} · ${seriesWins[0]}–${seriesWins[1]}`
          : `${formatClock(matchTimeLeft)} · Pts ${seriesPoints[0] + (match.points[0] || 0)}–${seriesPoints[1] + (match.points[1] || 0)}`;
      }
    }

    if (!el) return;
    el.classList.remove('urgent');
    if (waitingForFriend && roomCode) {
      el.textContent = 'WAITING FRIEND…';
      return;
    }
    if (mode === 'practice') {
      el.textContent = 'PRACTISE MODE';
      return;
    }
    if (match.phase === 'gameover') {
      el.textContent = 'GAME OVER';
      return;
    }
    if (localPaused && (mode === 'ai' || mode === 'local')) {
      el.textContent = 'PAUSED';
      return;
    }
    const activeLim = shotTimes[match.turn] || 0;
    const who = canLocalControl() ? 'YOUR TURN' : (mode === 'spectator' ? `P${match.turn + 1} TURN` : 'OPPONENT');
    if (mode === 'challenge' || activeLim <= 0) {
      el.textContent = `${who}`;
    } else {
      const val = Math.max(0, turnTimerSec);
      el.textContent = `${who} • 0:${String(val).padStart(2, '0')}`;
      if (match.phase === 'aim' && !isOfflineIdle && val <= 3) {
        el.classList.add('urgent');
      }
    }
  }

  function finishLocalTimedMatch() {
    if (match.phase === 'gameover') return;
    seriesPoints[0] += match.points[0] || 0;
    seriesPoints[1] += match.points[1] || 0;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    aiSlideAnim = null;
    const winner = seriesPoints[0] > seriesPoints[1]
      ? 0
      : (seriesPoints[1] > seriesPoints[0] ? 1 : (seriesWins[0] >= seriesWins[1] ? 0 : 1));
    match.phase = 'gameover';
    match.winner = winner;
    updateHUD();
    showVictoryModal(winner, 'time_up');
  }

  function handleTurnSettled(summary) {
    turnTimerSec = shotTimes[match.turn] || 0;
    turnTimerAcc = 0;
    shotWasBoost = false;
    if (mode === 'practice') {
      updatePracticeCounts();
      updateHUD();
      return;
    }
    // Recharge 1 Power Shot every 3 shots in local modes
    if (mode !== 'online' && match.shotCount > 0 && match.shotCount % 3 === 0 && powerCharges < 1) {
      powerCharges = 1;
      showToast('⚡ Power Shot recharged!');
    }

    if (summary) {
      if (summary.streak >= 2 && summary.outcome !== 'foul') {
        showToast(`🔥 ${summary.streak}× HOT STREAK!`);
      } else if (summary.outcome === 'challenge_won') {
        const stars = match.challengeStars || 1;
        const prev = Number(progress.challengeStars[activeChallengeId]) || 0;
        if (stars > prev) { progress.challengeStars[activeChallengeId] = stars; saveProgress(); }
        buildChallengePicker();
        showToast(`Challenge Complete! ${'★'.repeat(stars)}`);
      } else if (summary.outcome === 'challenge_failed') {
        showToast('Out of shots — tap Retry!');
      } else if (summary.outcome === 'queen_covered') {
        AudioFX.playQueenCover();
        showToast('Queen Covered! +50 Bonus');
      } else if (summary.outcome === 'queen_pending') {
        showToast('Cover the Queen next shot!');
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
      if (mode === 'online' || mode === 'spectator') {
        // Server handles BOARD_OVER / MATCH_OVER authoritatively
        return;
      }
      if ((mode === 'ai' || mode === 'local') && !tournamentActive && (totalBoards > 1 || durationSec > 0)) {
        if (match.winner === 0 || match.winner === 1) seriesWins[match.winner] += 1;
        seriesPoints[0] += match.points[0] || 0;
        seriesPoints[1] += match.points[1] || 0;
        const moreBoards = (totalBoards > 1 && boardNum < totalBoards) || (durationSec > 0 && matchTimeLeft > 0);
        if (moreBoards) {
          showToast(`Round ${boardNum}${totalBoards > 1 ? '/' + totalBoards : ''} complete! Next round…`);
          if (nextBoardLocalTimer) clearTimeout(nextBoardLocalTimer);
          nextBoardLocalTimer = setTimeout(() => {
            nextBoardLocalTimer = null;
            boardNum += 1;
            const startTurn = (boardNum - 1) % 2;
            match = new Engine.CarromMatch({ ruleMode: prefs.ruleMode, arenaId: prefs.arenaId, x2Pocket: Math.floor(Math.random() * 4), startTurn });
            turnTimerSec = shotTimes[match.turn] || 0;
            turnTimerAcc = 0;
            boardCacheKey = '';
            updateHUD();
            showToast(`Round ${boardNum}${totalBoards > 1 ? '/' + totalBoards : ''} — Break!`);
            if (mode === 'ai' && match.turn === 1) scheduleAITurn();
          }, 2600);
          return;
        }
        const overallWinner = totalBoards > 1
          ? (seriesWins[0] > seriesWins[1] ? 0 : (seriesWins[1] > seriesWins[0] ? 1 : (seriesPoints[0] >= seriesPoints[1] ? 0 : 1)))
          : (seriesPoints[0] > seriesPoints[1] ? 0 : (seriesPoints[1] > seriesPoints[0] ? 1 : (seriesWins[0] >= seriesWins[1] ? 0 : 1)));
        match.winner = overallWinner;
        if (mode === 'ai' && overallWinner === 0) {
          progress.matchesWon = (progress.matchesWon || 0) + 1;
          progress.coins = (progress.coins || 0) + (activePrize || 2000);
          saveProgress();
        }
        showVictoryModal(overallWinner, durationSec > 0 ? 'time_up' : 'completed');
        return;
      }

      if (mode === 'ai' && match.winner === 0) {
        progress.matchesWon = (progress.matchesWon || 0) + 1;
        progress.coins = (progress.coins || 0) + (activePrize || 2000);
        if (tournamentActive && tournamentRound === Engine.TOURNAMENT_ROUNDS.length) {
          progress.cupsWon = (progress.cupsWon || 0) + 1;
        }
        saveProgress();
      }
      showVictoryModal(match.winner);
      return;
    }

    if (mode === 'ai' && match.turn === 1) scheduleAITurn();
  }

  function scheduleAITurn() {
    if (aiTimer) clearTimeout(aiTimer);
    const fast = shotTimes[1] > 0 && shotTimes[1] <= 6;
    aiTimer = setTimeout(() => {
      aiTimer = null;
      if (mode !== 'ai' || match.phase !== 'aim' || match.turn !== 1 || localPaused) return;
      const shot = Engine.computeAIShot(match, 1, prefs.aiDiff);
      aiSlideAnim = { startX: match.striker.x, targetX: shot.sx, elapsed: 0, duration: fast ? 0.60 : 0.95, shot };
    }, fast ? 320 : 650);
  }

  // ---------- HUD & Tool Pills ----------
  function showToast(text) {
    const el = $('boardToast');
    el.textContent = text;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
  }

  function showSpeech(text) {
    const el = $('speechBubble');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    if (speechTimer) clearTimeout(speechTimer);
    speechTimer = setTimeout(() => el.classList.add('hidden'), 3200);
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
    if (isSys) div.textContent = text;
    else {
      const strong = document.createElement('strong');
      strong.textContent = `${name}:`;
      div.appendChild(strong);
      div.appendChild(document.createTextNode(' ' + text));
    }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function renderCoinTray(elId, count, colorClass, hasQueen) {
    const el = $(elId);
    if (!el) return;
    el.innerHTML = '';
    const total = Math.min(9, Math.max(0, count || 0));
    const shown = 5;
    const filled = Math.round((total / 9) * shown);
    for (let i = 0; i < shown; i++) {
      const pip = document.createElement('span');
      pip.className = 'tray-pip' + (i < filled ? ` filled-${colorClass}` : '');
      el.appendChild(pip);
    }
    if (hasQueen) {
      const q = document.createElement('span');
      q.className = 'tray-pip filled-queen';
      el.appendChild(q);
    }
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
      const strong = document.createElement('strong'); strong.textContent = `${r.round}. ${r.title}`;
      const sub = document.createElement('span'); sub.textContent = Engine.getArena(r.arenaId).name.split(' ')[0];
      step.appendChild(strong); step.appendChild(sub); bar.appendChild(step);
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

  function updatePracticeCounts() {
    if (!match || !match.pieces) return;
    let w = 0, b = 0, q = 0;
    for (let i = 0; i < match.pieces.length; i++) {
      const p = match.pieces[i];
      if (p.state === 'pocketed') {
        if (p.kind === 'white') w++;
        else if (p.kind === 'black') b++;
        else if (p.kind === 'queen') q++;
      }
    }
    if ($('pracWhiteCnt')) $('pracWhiteCnt').textContent = String(w);
    if ($('pracBlackCnt')) $('pracBlackCnt').textContent = String(b);
    if ($('pracQueenCnt')) $('pracQueenCnt').textContent = String(q);
    if ($('btnSpawnWhite')) $('btnSpawnWhite').classList.toggle('active', practiceTool === 'white');
    if ($('btnSpawnBlack')) $('btnSpawnBlack').classList.toggle('active', practiceTool === 'black');
    if ($('btnSpawnQueen')) $('btnSpawnQueen').classList.toggle('active', practiceTool === 'queen');
  }

  function updateHomeHeader() {
    const avatars = Engine.AVATARS || ['👑'];
    const myAv = avatars[prefs.avatar] || '👑';
    if ($('homeAvatarIcon')) $('homeAvatarIcon').textContent = myAv;
    if ($('homePlayerName')) $('homePlayerName').textContent = prefs.name || 'Champion';
    const walletFmt = (Number(progress.coins) || 0).toLocaleString();
    if ($('homeCoinWallet')) $('homeCoinWallet').textContent = walletFmt;
    if ($('worldCoinWallet')) $('worldCoinWallet').textContent = walletFmt;
    const ar = Engine.getArena(prefs.arenaId);
    if ($('homeArenaTag')) $('homeArenaTag').textContent = `🌍 ${ar.country || 'INDIA'} · ${ar.name.toUpperCase()} · 3D ROYAL`;
  }

  function updateHUD() {
    applyThemeVars();
    updateHomeHeader();
    const arena = Engine.getArena(match.arenaId);
    const ruleLabel = mode === 'practice' ? 'Practise' : (mode === 'challenge' ? 'Trick Shot' : (match.ruleMode === 'freestyle' ? 'Freestyle' : (match.ruleMode === 'disc' ? 'Disc Pool' : 'Classic')));
    const avatars = Engine.AVATARS || ['👑', '🤖'];

    $('arenaSubLabel').textContent = `${arena.country || arena.name} · ${tournamentActive ? 'Royal Cup' : ruleLabel}`;
    $('hudModeLabel').textContent = mode === 'practice' ? 'PRACTISE 3D' : (mode === 'challenge' ? 'TRICK SHOT' : (tournamentActive ? `ROYAL CUP R${tournamentRound}` : `${ruleLabel.toUpperCase()} ${prefs.view3D ? '3D' : '2D'}`));
    if ($('hudArenaShort')) $('hudArenaShort').textContent = `${arena.country || arena.name.split(' ')[0]} · ${arena.name.split(' ')[0].toUpperCase()}`;
    if ($('hudPrizeVal')) $('hudPrizeVal').textContent = (mode === 'practice' || mode === 'challenge') ? 'FREE' : activePrize.toLocaleString();

    if ($('practiceBar')) {
      $('practiceBar').classList.toggle('hidden', mode !== 'practice');
      if (mode === 'practice') updatePracticeCounts();
    }

    const qs = $('hudQueenStatus');
    qs.className = 'queen-status';
    if (mode === 'practice') {
      qs.textContent = practiceTool ? `Tap board to place ${practiceTool}` : 'Sandbox · Unlimited Shots';
    } else if (mode === 'challenge' && match.challenge) {
      const remW = match.pieces.filter((p) => p.kind === 'white' && p.state === 'active').length;
      const remQ = match.queen && match.queen.state === 'active' ? 1 : 0;
      qs.textContent = `${remW + remQ} target${remW + remQ === 1 ? '' : 's'} left`;
    } else if (match.ruleMode === 'disc') qs.textContent = 'No Queen';
    else if (match.queenState === 'pending_cover') { qs.textContent = `Cover Queen (P${match.queenOwner + 1})`; qs.classList.add('pending'); }
    else if (match.queenState === 'covered') { qs.textContent = `Queen: ${(players[match.queenOwner] && players[match.queenOwner].name) || 'P' + (match.queenOwner + 1)}`; qs.classList.add('covered'); }
    else qs.textContent = 'Queen on Board';

    $('nameP0').textContent = players[0] ? players[0].name : 'Player 1';
    $('nameP1').textContent = players[1] ? players[1].name : 'Waiting…';
    $('avatarP0').textContent = avatars[prefs.avatar] || '👑';
    $('avatarP1').textContent = mode === 'ai' ? '🤖' : (mode === 'practice' ? '🎯' : (mode === 'challenge' ? '★' : (avatars[(players[1] && players[1].avatar) || 1] || '🐯')));
    $('scoreP0').textContent = String(match.points[0]);
    $('scoreP1').textContent = String(match.points[1]);

    const s0 = match.streaks ? (match.streaks[0] || 0) : 0;
    const s1 = match.streaks ? (match.streaks[1] || 0) : 0;
    if ($('streakP0')) { $('streakP0').classList.toggle('hidden', s0 < 2); $('streakP0').textContent = `🔥 ${s0}×`; }
    if ($('streakP1')) { $('streakP1').classList.toggle('hidden', s1 < 2); $('streakP1').textContent = `🔥 ${s1}×`; }

    renderCoinTray('trayP0', match.coinsPotted[0], 'white', match.queenState === 'covered' && match.queenOwner === 0);
    renderCoinTray('trayP1', match.coinsPotted[1], 'black', match.queenState === 'covered' && match.queenOwner === 1);

    if (mode === 'challenge' && match.challenge) {
      const remW = match.pieces.filter((p) => p.kind === 'white' && p.state === 'active').length;
      const remQ = match.queen && match.queen.state === 'active' ? 1 : 0;
      $('roleP0').textContent = 'Targets'; $('roleP1').textContent = 'Goal';
      $('coinsP0').textContent = `${Math.max(0, match.challenge.targetTotal - (remW + remQ))}/${match.challenge.targetTotal}`;
      $('coinsP1').textContent = `Par ${match.challenge.par}`;
    } else if (match.ruleMode === 'freestyle') {
      $('roleP0').textContent = 'Goal 120'; $('roleP1').textContent = 'Goal 120';
      $('coinsP0').textContent = `${match.coinsPotted[0]} pot`; $('coinsP1').textContent = `${match.coinsPotted[1]} pot`;
    } else {
      $('roleP0').textContent = 'White'; $('roleP1').textContent = 'Black';
      $('coinsP0').textContent = `${match.coinsPotted[0]}/9`; $('coinsP1').textContent = `${match.coinsPotted[1]}/9`;
    }

    $('cardP0').classList.toggle('active', match.phase !== 'gameover' && match.turn === 0);
    $('cardP1').classList.toggle('active', match.phase !== 'gameover' && match.turn === 1);

    $('shotCountBadge').textContent = `Shot ${match.shotCount}`;
    $('metaPlayMode').textContent = mode === 'challenge' ? 'Trick Shot' : (tournamentActive ? `Royal Cup R${tournamentRound}/3` : (mode === 'ai' ? `vs AI (${prefs.aiDiff})` : (mode === 'local' ? 'Pass & Play' : (mode === 'spectator' ? 'Spectating' : 'Online Live'))));
    $('metaArena').textContent = arena.name;
    if ($('metaCamera')) $('metaCamera').textContent = prefs.view3D ? '3D Royal' : '2D Top';
    $('metaX2').textContent = match.x2Pocket >= 0 ? `Corner ${match.x2Pocket + 1}` : 'Off';
    if ($('metaFormat')) $('metaFormat').textContent = mode === 'challenge' ? 'Trick Shot' : Engine.getMatchFormat(matchFormat).label;
    if ($('metaShotClock')) $('metaShotClock').textContent = mode === 'challenge' ? 'Off' : formatShotSummary(shotTimes);
    $('metaWatchers').textContent = String(watchCount);
    const maxStars = (Engine.TRICK_SHOTS || []).length * 3;
    const totalStars = getTotalChallengeStars();
    if ($('metaProgress')) $('metaProgress').textContent = `${progress.cupsWon} 🏆 · ${totalStars}/${maxStars} ★`;
    if ($('totalStarsLabel')) $('totalStarsLabel').textContent = `${totalStars} / ${maxStars} ★`;

    const isNetMatch = (mode === 'online' || mode === 'spectator') && roomCode;
    $('roomCodeContainer').classList.toggle('hidden', !isNetMatch);
    $('roomCodeText').textContent = activeOtp ? `OTP ${formatOtp(activeOtp)} · ${roomCode}` : (roomCode || '—');
    $('metaRttRow').classList.toggle('hidden', !wsOpen || rttMs === null);
    if (rttMs !== null) $('metaRtt').textContent = `${rttMs} ms`;

    const wb = $('waitingRoomBanner');
    if (wb) {
      const showWait = waitingForFriend && !!roomCode && mode === 'online';
      wb.classList.toggle('hidden', !showWait);
      if (showWait) {
        if ($('waitRoomTitle')) $('waitRoomTitle').textContent = activeOtp ? `Waiting for friend · OTP ${formatOtp(activeOtp)}` : `Waiting for friend · Room ${roomCode}`;
        if ($('waitRoomSummary')) $('waitRoomSummary').textContent = `${Engine.getMatchFormat(matchFormat).label} · ${formatShotSummary(shotTimes)} · ${arena.name}`;
      }
    }

    const canShoot = canLocalControl();
    const uiStrikerX = match.striker ? String(flipView ? -match.striker.x : match.striker.x) : '0';
    strikerSlider.disabled = !canShoot;
    if ($('btnStrikeNow')) $('btnStrikeNow').disabled = !canShoot;
    if (match.striker) strikerSlider.value = uiStrikerX;

    const showBoth = !!bothSideSliders && mode !== 'spectator';
    const stageCol = document.querySelector('.stage-col');
    if (stageCol) stageCol.classList.toggle('dual-sliders', showBoth);
    if ($('topSliderDock')) $('topSliderDock').classList.toggle('hidden', !showBoth);
    if (strikerSliderTop) {
      strikerSliderTop.disabled = !canShoot;
      if (match.striker) strikerSliderTop.value = uiStrikerX;
    }
    if ($('btnStrikeTop')) $('btnStrikeTop').disabled = !canShoot;
    const isTopActive = showBoth && canShoot && ((match.turn === 1 && !flipView) || (match.turn === 0 && flipView));
    const isBotActive = canShoot && (!showBoth || !isTopActive);
    if ($('topSliderDock')) $('topSliderDock').classList.toggle('slider-dock-active', isTopActive);
    if ($('bottomSliderDock')) $('bottomSliderDock').classList.toggle('slider-dock-active', isBotActive);
    const topPlayerName = (players[flipView ? 0 : 1] && players[flipView ? 0 : 1].name) || 'Player 2';
    const botPlayerName = (players[flipView ? 1 : 0] && players[flipView ? 1 : 0].name) || 'Player 1';
    if ($('topSliderCaption')) $('topSliderCaption').textContent = `← ${topPlayerName.toUpperCase()} (TOP SLIDE) →`;
    if ($('bottomSliderCaption')) $('bottomSliderCaption').textContent = showBoth ? `← ${botPlayerName.toUpperCase()} (BOTTOM SLIDE) →` : '← SLIDE TO POSITION →';

    // Tool pills state
    if ($('btnToggle3D')) {
      $('btnToggle3D').textContent = prefs.view3D ? '🎥 3D' : '🗺️ 2D';
      $('btnToggle3D').classList.toggle('active', prefs.view3D);
    }
    if ($('btnBankAim')) $('btnBankAim').classList.toggle('active', prefs.bankAim);
    if ($('btnFlipBoard')) $('btnFlipBoard').classList.toggle('active', flipView && mode === 'local');
    if ($('btnBothSliders')) $('btnBothSliders').classList.toggle('active', showBoth);
    if ($('btnPauseTimer')) {
      const showPause = (mode === 'ai' || mode === 'local') && localClockArmed && match.phase !== 'gameover' && (durationSec > 0 || shotTimes[0] > 0 || shotTimes[1] > 0);
      $('btnPauseTimer').classList.toggle('hidden', !showPause);
      $('btnPauseTimer').textContent = localPaused ? '▶️ Resume' : '⏸️ Pause';
      $('btnPauseTimer').classList.toggle('active', localPaused);
    }
    if ($('btnPowerShot')) {
      const canBoost = mode !== 'online' && mode !== 'spectator' && powerCharges > 0;
      $('btnPowerShot').disabled = !canBoost;
      $('btnPowerShot').classList.toggle('boost-active', powerArmed && canBoost);
      if ($('powerChargeBadge')) $('powerChargeBadge').textContent = String(powerCharges);
    }
    if ($('btnUndoShot')) {
      $('btnUndoShot').disabled = !undoStack || (mode !== 'ai' && mode !== 'challenge');
    }

    if (match.phase === 'gameover') $('turnHint').textContent = 'Finished';
    else if (waitingForFriend && roomCode) $('turnHint').textContent = 'Share room link on WhatsApp!';
    else if (match.phase === 'simulating') $('turnHint').textContent = 'Coins moving…';
    else if (mode === 'spectator') $('turnHint').textContent = `Watching P${match.turn + 1}`;
    else if (canShoot) $('turnHint').textContent = powerArmed ? '⚡ Power Shot Ready!' : 'Drag to Aim • Release to Strike';
    else $('turnHint').textContent = mode === 'ai' ? 'AI lining up…' : 'Opponent turn…';

    $('btnLeaveOrForfeit').textContent = mode === 'online' ? 'Forfeit' : 'Lobby';
    $('btnQuickRestart').disabled = mode === 'online' || mode === 'spectator';

    updateTurnTimerUI();
    renderTournamentBar();
    renderChallengeBar();
  }

  function showVictoryModal(winner, reason) {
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
      if (won) { starsEl.textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars); starsEl.classList.remove('hidden'); }
      $('victorySub').textContent = won ? `Solved in ${match.shotCount} shot${match.shotCount === 1 ? '' : 's'} (Par ${match.challenge.par}).` : `Clear within ${match.challenge.maxShots} shots to pass.`;
      $('vicName0').textContent = 'Shots Used'; $('vicName1').textContent = 'Par Goal';
      $('vicScore0').textContent = String(match.shotCount); $('vicScore1').textContent = String(match.challenge.par);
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
        $('victorySub').textContent = `Defeated ${rInfo.opponent}. Next: ${nextInfo.title}.`;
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
        $('victorySub').textContent = `${rInfo.opponent} advances. Retry the round!`;
        $('btnRematch').textContent = 'Retry Round';
        $('btnRematch').dataset.action = 'retry-round';
      }
      $('vicName0').textContent = players[0].name; $('vicName1').textContent = players[1].name;
      $('vicScore0').textContent = String(match.points[0]); $('vicScore1').textContent = String(match.points[1]);
    } else {
      const wName = (players[winner] && players[winner].name) || `Player ${winner + 1}`;
      $('victoryTitle').textContent = mode === 'online' ? (winner === mySeat ? 'Victory! You Won!' : `${wName} Wins`) : `${wName} Wins!`;
      if (totalBoards > 1) {
        $('victorySub').textContent = `${Engine.getMatchFormat(matchFormat).label} Complete · Rounds ${seriesWins[0]}–${seriesWins[1]} · Total Pts ${seriesPoints[0]}–${seriesPoints[1]}`;
        $('vicScore0').textContent = `${seriesWins[0]}R (${seriesPoints[0]})`;
        $('vicScore1').textContent = `${seriesWins[1]}R (${seriesPoints[1]})`;
      } else if (durationSec > 0) {
        $('victorySub').textContent = `${reason === 'time_up' ? 'Time Up!' : 'Finished!'} · ${Engine.getMatchFormat(matchFormat).label} · Total Points`;
        $('vicScore0').textContent = String(seriesPoints[0]);
        $('vicScore1').textContent = String(seriesPoints[1]);
      } else {
        $('victorySub').textContent = `Finished in ${match.shotCount} shots.`;
        $('vicScore0').textContent = String(match.points[0]);
        $('vicScore1').textContent = String(match.points[1]);
      }
      $('vicName0').textContent = players[0].name; $('vicName1').textContent = players[1].name;
      $('btnRematch').textContent = mode === 'online' ? 'Request Rematch' : 'Play Again';
      $('btnRematch').dataset.action = 'rematch';
    }
    $('victoryModal').classList.remove('hidden');
  }

  // ---------- Friend-Sharing Suite (QR + WhatsApp + Private Room Link + Score Card PNG) ----------
  function getPrivateRoomUrl(code, otp) {
    if (!code) return APK_RELEASE_URL;
    const qParam = otp ? `?otp=${otp}` : `?join=${code}`;
    if (!IS_ANDROID_APP && location.protocol.startsWith('http')) {
      return `${location.origin}${location.pathname}${qParam}`;
    }
    return APK_RELEASE_URL;
  }

  function getShareText(tab) {
    const pName = (prefs.name || 'Champion').trim();
    const maxStars = (Engine.TRICK_SHOTS || []).length * 3;
    const totalStars = getTotalChallengeStars();
    if (tab === 'room' && roomCode) {
      const otpLine = activeOtp ? `Game OTP: ${formatOtp(activeOtp)}\n` : '';
      const qParam = activeOtp ? `?otp=${activeOtp}` : `?join=${roomCode}`;
      const joinLink = (!IS_ANDROID_APP && location.protocol.startsWith('http'))
        ? `${location.origin}${location.pathname}${qParam}`
        : `Code: ${roomCode}`;
      const fmtLabel = Engine.getMatchFormat(matchFormat).label;
      return `👑 Join my Carrom King 3D Private Room!\n${otpLine}Room Code: ${roomCode}\nFormat: ${fmtLabel} · Shot Timer: ${formatShotSummary(shotTimes)}\nDirect Link: ${joinLink}\nDownload Android APK (v1.5): ${APK_RELEASE_URL}`;
    }
    return `👑 Play Carrom King 3D with me!\n${pName} · ${progress.cupsWon} 🏆 Cups · ${totalStars}/${maxStars} ★ Stars\nDownload Free Offline Android APK (v1.5):\n${APK_RELEASE_URL}`;
  }

  function shareRoomOnWhatsApp() {
    if (!roomCode) return showToast('Create a Private Room first');
    const txt = getShareText('room');
    if (window.AndroidBridge && typeof window.AndroidBridge.shareToWhatsApp === 'function') {
      window.AndroidBridge.shareToWhatsApp(txt);
      return;
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
  }

  function getShareQrUrl(tab) {
    if (tab === 'room' && roomCode) {
      return getPrivateRoomUrl(roomCode, activeOtp);
    }
    return APK_RELEASE_URL;
  }

  function renderShareModal(tab) {
    activeShareTab = tab || (roomCode ? 'room' : 'apk');
    $('tabShareApk').classList.toggle('active', activeShareTab === 'apk');
    $('tabShareRoom').classList.toggle('active', activeShareTab === 'room');
    $('shareMessageBox').value = getShareText(activeShareTab);
    $('shareQrCaption').textContent = (activeShareTab === 'room' && roomCode)
      ? (activeOtp ? `Scan OTP ${formatOtp(activeOtp)}` : `Scan to Join ${roomCode}`)
      : 'Scan to Download APK v1.5';
    if (QR) {
      QR.draw($('shareQrCanvas'), getShareQrUrl(activeShareTab), { size: 220, fg: '#2b160b', bg: '#fbf4e6', quiet: 3 });
    }
  }

  function openShareModal(preferredTab) {
    renderShareModal(preferredTab || (roomCode ? 'room' : 'apk'));
    $('shareModal').classList.remove('hidden');
  }

  function generateAndShareScoreCard() {
    const c = document.createElement('canvas');
    c.width = 800; c.height = 480;
    const g = c.getContext('2d');

    const bg = g.createLinearGradient(0, 0, 800, 480);
    bg.addColorStop(0, '#3e2315'); bg.addColorStop(0.5, '#24140c'); bg.addColorStop(1, '#120a06');
    g.fillStyle = bg; g.fillRect(0, 0, 800, 480);
    g.strokeStyle = '#e6ba5e'; g.lineWidth = 8; g.strokeRect(18, 18, 764, 444);
    g.strokeStyle = 'rgba(247, 217, 140, 0.35)'; g.lineWidth = 2; g.strokeRect(30, 30, 740, 420);

    // Header crown & title
    g.fillStyle = '#ffe18f'; g.font = 'bold 42px Georgia, serif'; g.textAlign = 'left';
    g.fillText('👑 Carrom King 3D', 58, 96);
    g.fillStyle = '#cab89c'; g.font = '20px sans-serif';
    g.fillText(`${Engine.getArena(match.arenaId).name} · ${mode === 'challenge' ? 'Trick Shot' : match.ruleMode.toUpperCase()}`, 62, 130);

    // Score card box
    g.fillStyle = 'rgba(18, 11, 7, 0.65)';
    g.fillRect(58, 165, 450, 175);
    g.strokeStyle = '#c79739'; g.lineWidth = 2; g.strokeRect(58, 165, 450, 175);

    g.fillStyle = '#fff3d6'; g.font = 'bold 28px Georgia, serif';
    g.fillText(players[0] ? players[0].name : 'Champion', 82, 215);
    g.fillStyle = '#ffe28c'; g.font = 'bold 54px Georgia, serif';
    g.fillText(String(match.points[0]), 82, 282);

    g.fillStyle = '#cab89c'; g.font = 'bold 24px sans-serif'; g.textAlign = 'center';
    g.fillText('VS', 252, 260);

    g.fillStyle = '#fff3d6'; g.font = 'bold 24px Georgia, serif'; g.textAlign = 'right';
    g.fillText(players[1] ? players[1].name : 'Opponent', 484, 215);
    g.fillStyle = '#ff9d8c'; g.font = 'bold 48px Georgia, serif';
    g.fillText(String(match.points[1]), 484, 282);

    g.textAlign = 'left'; g.fillStyle = '#e6c57a'; g.font = 'bold 19px sans-serif';
    g.fillText(`🏆 Cups: ${progress.cupsWon}    ★ Stars: ${getTotalChallengeStars()}/${Engine.TRICK_SHOTS.length * 3}    Wins: ${progress.matchesWon}`, 62, 386);
    g.fillStyle = '#c4b196'; g.font = '15px sans-serif';
    g.fillText('Scan QR to play Carrom King 3D v1.5 on Android!', 62, 420);

    // Embedded scannable QR code
    if (QR) {
      const qrC = document.createElement('canvas');
      QR.draw(qrC, getShareQrUrl(activeShareTab), { size: 200, fg: '#2b160b', bg: '#fbf4e6', quiet: 3 });
      g.fillStyle = '#fbf4e6'; g.fillRect(542, 130, 200, 200);
      g.drawImage(qrC, 542, 130);
      g.fillStyle = '#ffe18f'; g.font = 'bold 15px sans-serif'; g.textAlign = 'center';
      g.fillText(activeShareTab === 'room' && roomCode ? (activeOtp ? `OTP: ${formatOtp(activeOtp)}` : `JOIN: ${roomCode}`) : 'GET APK v1.5', 642, 355);
    }

    const dataUrl = c.toDataURL('image/png');
    const caption = getShareText(activeShareTab);
    if (window.AndroidBridge && typeof window.AndroidBridge.shareImageDataUrl === 'function') {
      try {
        window.AndroidBridge.shareImageDataUrl(dataUrl, caption);
        showToast('Opening Android Share Sheet…');
        return;
      } catch (_) {}
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `carrom-king-card-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('Score Card PNG saved!');
  }

  function extractRoomCode(raw) {
    const up = String(raw || '').toUpperCase();
    const m = up.match(/\bCK[A-Z0-9]{4}\b/);
    return m ? m[0] : up.trim().slice(0, 10);
  }

  function formatOtp(otp) {
    const digits = String(otp || '').replace(/\D/g, '').slice(0, 6);
    return digits.length === 6 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
  }

  function extractOtpCode(raw) {
    const s = String(raw || '');
    const m = s.match(/\b(\d{6})\b/);
    if (m) return m[1];
    const compact = s.replace(/[\s-]/g, '');
    const m2 = compact.match(/(\d{6})/);
    return m2 ? m2[1] : '';
  }

  function getAdminOtpQrUrl(pass) {
    if (!pass) return APK_RELEASE_URL;
    if (!IS_ANDROID_APP && location.protocol.startsWith('http')) {
      return `${location.origin}${location.pathname}?otp=${pass.otp}`;
    }
    return APK_RELEASE_URL;
  }

  function getAdminOtpInviteText(pass) {
    if (!pass) return '';
    const arenaName = Engine.getArena(pass.arenaId).name;
    const ruleLabel = pass.ruleMode === 'freestyle' ? 'Freestyle' : (pass.ruleMode === 'disc' ? 'Disc Pool' : 'Classic');
    const fmtLabel = Engine.getMatchFormat(pass.matchFormat).label;
    const timerLabel = formatShotSummary(pass.shotTimes);
    const minsLeft = Math.max(1, Math.round((pass.expiresAt - Date.now()) / 60000));
    const linkLine = (!IS_ANDROID_APP && location.protocol.startsWith('http'))
      ? `${location.origin}${location.pathname}?otp=${pass.otp}\n`
      : '';
    return `🔐 Carrom King 3D — Online Multiplayer OTP\nGame OTP: ${formatOtp(pass.otp)} (Room: ${pass.code})\n${arenaName} · ${ruleLabel} · ${fmtLabel} · Timer: ${timerLabel}\nPrize: ${Number(pass.prize || 2000).toLocaleString()} · Valid ~${minsLeft} min\n${linkLine}APK v1.5: ${APK_RELEASE_URL}`;
  }

  function updateAdminServerRow() {
    const row = $('adminLanRow');
    if (!row) return;
    row.classList.toggle('hidden', !IS_ANDROID_APP && wsOpen);
    if ($('adminLanInput') && !$('adminLanInput').value) {
      $('adminLanInput').value = customWsUrl || '';
    }
  }

  function renderAdminOtpCard(pass) {
    selectedAdminPass = pass || null;
    const card = $('adminLatestOtpCard');
    if (!card) return;
    if (!pass) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    const arenaName = Engine.getArena(pass.arenaId).name.split(' ')[0];
    const minsLeft = Math.max(0, Math.round((pass.expiresAt - Date.now()) / 60000));
    $('adminOtpDisplay').textContent = formatOtp(pass.otp);
    $('adminOtpRoomBadge').textContent = pass.code;
    $('adminOtpMeta').textContent = `${arenaName} · ${pass.ruleMode} · Prize ${Number(pass.prize || 2000).toLocaleString()} · ${pass.seatsFilled || 0}/2 · ${pass.status.toUpperCase()}${pass.status === 'active' ? ` (${minsLeft}m)` : ''}`;
    $('adminOtpMsgBox').value = getAdminOtpInviteText(pass);
    $('adminOtpQrCaption').textContent = `Scan OTP ${formatOtp(pass.otp)}`;
    if (QR) {
      QR.draw($('adminOtpQrCanvas'), getAdminOtpQrUrl(pass), { size: 180, fg: '#2b160b', bg: '#fbf4e6', quiet: 3 });
    }
  }

  function renderAdminOtpList() {
    const listEl = $('adminOtpList');
    if (!listEl) return;
    if (!adminPasses || !adminPasses.length) {
      listEl.innerHTML = '<div style="font-size:0.76rem;color:var(--ivory-muted);font-style:italic;">No OTP passes created yet.</div>';
      return;
    }
    listEl.innerHTML = '';
    adminPasses.forEach((p) => {
      const item = document.createElement('div');
      item.className = 'admin-pass-item';
      const arenaShort = Engine.getArena(p.arenaId).name.split(' ')[0];
      const names = (p.playerNames && p.playerNames.length) ? ` (${p.playerNames.join(' vs ')})` : '';
      const main = document.createElement('div');
      main.className = 'admin-pass-main';
      main.innerHTML = `
        <div class="admin-pass-code">
          <span>${escapeHtml(formatOtp(p.otp))}</span>
          <span style="font-size:0.72rem;color:var(--ivory-muted);">${escapeHtml(p.code)}</span>
          <span class="otp-status-badge ${escapeHtml(p.status)}">${escapeHtml(p.status)}</span>
        </div>
        <div class="admin-pass-sub">${escapeHtml(arenaShort)} · ${escapeHtml(p.ruleMode)} · ${p.seatsFilled || 0}/2${escapeHtml(names)} · Uses ${p.uses || 0}</div>
      `;
      const actions = document.createElement('div');
      actions.className = 'admin-pass-actions';

      const btnShare = document.createElement('button');
      btnShare.type = 'button';
      btnShare.className = 'btn btn-share btn-xs';
      btnShare.textContent = 'Share';
      btnShare.addEventListener('click', () => renderAdminOtpCard(p));
      actions.appendChild(btnShare);

      if (p.status === 'active') {
        const btnRevoke = document.createElement('button');
        btnRevoke.type = 'button';
        btnRevoke.className = 'btn btn-danger btn-xs';
        btnRevoke.textContent = 'Revoke';
        btnRevoke.addEventListener('click', () => {
          wsSend({ type: 'ADMIN_REVOKE_OTP', otp: p.otp });
        });
        actions.appendChild(btnRevoke);
      }
      item.appendChild(main);
      item.appendChild(actions);
      listEl.appendChild(item);
    });
  }

  function setAdminViewUnlocked(unlocked) {
    isAdminAuthed = !!unlocked;
    if ($('adminLockView')) $('adminLockView').classList.toggle('hidden', isAdminAuthed);
    if ($('adminDashView')) $('adminDashView').classList.toggle('hidden', !isAdminAuthed);
  }

  function openAdminModal() {
    updateAdminServerRow();
    setAdminViewUnlocked(isAdminAuthed && wsOpen);
    $('lobbyModal').classList.add('hidden');
    $('adminModal').classList.remove('hidden');
    if (isAdminAuthed && wsOpen) {
      wsSend({ type: 'ADMIN_LIST_OTPS' });
    }
  }

  // ---------- Start Matches ----------
  function resetMatchState() {
    if (aiTimer) clearTimeout(aiTimer);
    if (nextBoardLocalTimer) { clearTimeout(nextBoardLocalTimer); nextBoardLocalTimer = null; }
    aiSlideAnim = null; remoteAim = null; lockedAim = null;
    undoStack = null; powerCharges = 1; powerArmed = false;
    localPaused = false; waitingForFriend = false;
    turnTimerAcc = 0; matchClockAcc = 0; shotWasBoost = false;
    trails.clear(); particles.length = 0; dropAnims.length = 0; floatTexts.length = 0;
    boardCacheKey = '';
  }

  function applyRoomMeta(msg) {
    if (!msg) return;
    if (msg.matchFormat) {
      const fmt = Engine.getMatchFormat(msg.matchFormat);
      matchFormat = fmt.id;
      totalBoards = typeof msg.totalBoards === 'number' ? msg.totalBoards : fmt.totalBoards;
      durationSec = typeof msg.durationSec === 'number' ? msg.durationSec : fmt.durationSec;
    }
    if (Array.isArray(msg.shotTimes)) {
      shotTimes = [Number(msg.shotTimes[0]) || 0, Number(msg.shotTimes[1]) || 0];
    }
    if (typeof msg.shotTimeLeft === 'number') {
      turnTimerSec = msg.shotTimeLeft;
      turnTimerAcc = 0;
    }
    if (typeof msg.matchTimeLeft === 'number') {
      matchTimeLeft = msg.matchTimeLeft;
    }
    if (typeof msg.boardNum === 'number') boardNum = msg.boardNum;
    if (Array.isArray(msg.seriesWins)) seriesWins = [msg.seriesWins[0] || 0, msg.seriesWins[1] || 0];
    if (Array.isArray(msg.seriesPoints)) seriesPoints = [msg.seriesPoints[0] || 0, msg.seriesPoints[1] || 0];
  }

  function closeHomeScreen() {
    if ($('homeScreen')) $('homeScreen').classList.add('hidden');
  }

  function openHomeScreen() {
    updateHomeHeader();
    if ($('homeScreen')) $('homeScreen').classList.remove('hidden');
  }

  function startLocalMatch(newMode) {
    if (mode === 'online' || mode === 'spectator') wsSend({ type: 'ROOM_LEAVE' });
    resetMatchState();
    practiceTool = null; draggingCoin = null;
    const fmt = Engine.getMatchFormat(prefs.matchFormat);
    matchFormat = fmt.id;
    totalBoards = fmt.totalBoards;
    durationSec = fmt.durationSec;
    boardNum = 1;
    seriesWins = [0, 0];
    seriesPoints = [0, 0];
    matchTimeLeft = fmt.durationSec;
    shotTimes = [prefs.shotTimeP0, prefs.shotTimeP1];
    turnTimerSec = shotTimes[0] || 0;
    localClockArmed = true;

    tournamentActive = false; tournamentRound = 0; activeChallengeId = null;
    bothSideSliders = (newMode === 'local');
    mode = newMode; flipView = false; mySeat = 0; roomCode = null; activeOtp = null;
    activePrize = Engine.getArena(prefs.arenaId).prizePool || 2000;
    reconnectToken = null; watchCount = 0;
    const cleanName = ($('playerNameInput').value || prefs.name || 'Champion').trim().slice(0, 20) || 'Champion';
    const cleanName2 = (($('player2NameInput') && $('player2NameInput').value) || prefs.player2Name || 'Player 2').trim().slice(0, 20) || 'Player 2';
    prefs.name = cleanName;
    prefs.player2Name = cleanName2;
    savePrefs();
    players = newMode === 'ai'
      ? [{ name: cleanName, strikerSkin: prefs.strikerSkin, avatar: prefs.avatar }, { name: `AI ${prefs.aiDiff.charAt(0).toUpperCase() + prefs.aiDiff.slice(1)}`, strikerSkin: 'obsidian', avatar: 1 }]
      : [{ name: cleanName, strikerSkin: prefs.strikerSkin, avatar: prefs.avatar }, { name: cleanName2, strikerSkin: 'emerald', avatar: 2 }];
    match = new Engine.CarromMatch({ ruleMode: prefs.ruleMode, arenaId: prefs.arenaId, x2Pocket: Math.floor(Math.random() * 4), startTurn: 0 });
    closeHomeScreen();
    $('lobbyModal').classList.add('hidden'); $('victoryModal').classList.add('hidden');
    if ($('playersModal')) $('playersModal').classList.add('hidden');
    if ($('worldModal')) $('worldModal').classList.add('hidden');
    if ($('shopModal')) $('shopModal').classList.add('hidden');
    updateHUD();
    showSpeech('Good luck! 🤝');
    showToast(newMode === 'local' ? `${cleanName} vs ${cleanName2} · Both-Side Sliders ON` : `${Engine.getArena(prefs.arenaId).country || ''} · Prize ${activePrize.toLocaleString()}`);
    addChatLine('', `Started ${prefs.ruleMode.toUpperCase()} (${fmt.label}, ${formatShotSummary(shotTimes)})${newMode === 'local' ? ` — ${cleanName} vs ${cleanName2}` : ''}.`, true);
  }

  function startPracticeMode(arenaId) {
    if (mode === 'online' || mode === 'spectator') wsSend({ type: 'ROOM_LEAVE' });
    resetMatchState();
    practiceTool = null; draggingCoin = null;
    matchFormat = 'single'; totalBoards = 1; durationSec = 0; boardNum = 1;
    seriesWins = [0, 0]; seriesPoints = [0, 0]; matchTimeLeft = 0;
    shotTimes = [0, 0]; turnTimerSec = 0; localClockArmed = false;
    tournamentActive = false; tournamentRound = 0; activeChallengeId = null; bothSideSliders = false;
    if (arenaId) { prefs.arenaId = arenaId; savePrefs(); }
    mode = 'practice'; flipView = false; mySeat = 0; roomCode = null; activeOtp = null; activePrize = 0; watchCount = 0;
    match = Engine.createPracticeMatch(prefs.arenaId);
    players = [{ name: prefs.name || 'Champion', strikerSkin: prefs.strikerSkin, avatar: prefs.avatar }, { name: 'Sandbox', strikerSkin: 'ivory', avatar: 1 }];
    closeHomeScreen();
    $('lobbyModal').classList.add('hidden'); $('victoryModal').classList.add('hidden');
    if ($('worldModal')) $('worldModal').classList.add('hidden');
    if ($('shopModal')) $('shopModal').classList.add('hidden');
    boardCacheKey = '';
    updateHUD();
    showToast('🎯 Practise Mode — Tap Hex coins or drag freely!');
  }

  function startTournament(roundNum) {
    if (mode === 'online' || mode === 'spectator') wsSend({ type: 'ROOM_LEAVE' });
    resetMatchState();
    practiceTool = null; draggingCoin = null;
    matchFormat = 'single'; totalBoards = 1; durationSec = 0; boardNum = 1;
    seriesWins = [0, 0]; seriesPoints = [0, 0]; matchTimeLeft = 0;
    shotTimes = [prefs.shotTimeP0, prefs.shotTimeP1];
    turnTimerSec = shotTimes[0] || 0;
    localClockArmed = true;

    const rIdx = Math.max(1, Math.min(Engine.TOURNAMENT_ROUNDS.length, roundNum || 1)) - 1;
    const rInfo = Engine.TOURNAMENT_ROUNDS[rIdx];
    tournamentActive = true; tournamentRound = rInfo.round; activeChallengeId = null; bothSideSliders = false;
    mode = 'ai'; flipView = false; mySeat = 0; roomCode = null; activeOtp = null;
    activePrize = rInfo.round === 3 ? 50000 : (rInfo.round === 2 ? 20000 : 10000);
    watchCount = 0;
    prefs.aiDiff = rInfo.diff; prefs.arenaId = rInfo.arenaId;
    const cleanName = ($('playerNameInput').value || prefs.name || 'Champion').trim().slice(0, 20) || 'Champion';
    prefs.name = cleanName; savePrefs();
    players = [{ name: cleanName, strikerSkin: prefs.strikerSkin, avatar: prefs.avatar }, { name: rInfo.opponent, strikerSkin: rInfo.round === 3 ? 'crimson' : 'obsidian', avatar: 1 }];
    match = new Engine.CarromMatch({ ruleMode: rInfo.ruleMode, arenaId: rInfo.arenaId, x2Pocket: Math.floor(Math.random() * 4) });
    closeHomeScreen();
    $('lobbyModal').classList.add('hidden'); $('victoryModal').classList.add('hidden');
    updateHUD();
    showToast(`Royal Cup ${rInfo.title} — ${Engine.getArena(rInfo.arenaId).name}`);
    addChatLine('', `🏆 Royal Cup R${rInfo.round}: vs ${rInfo.opponent}.`, true);
  }

  function startChallenge(challengeId) {
    if (mode === 'online' || mode === 'spectator') wsSend({ type: 'ROOM_LEAVE' });
    resetMatchState();
    practiceTool = null; draggingCoin = null;
    matchFormat = 'single'; totalBoards = 1; durationSec = 0; boardNum = 1;
    seriesWins = [0, 0]; seriesPoints = [0, 0]; matchTimeLeft = 0;
    shotTimes = [0, 0]; turnTimerSec = 0; localClockArmed = false;

    tournamentActive = false; tournamentRound = 0; activeChallengeId = challengeId; bothSideSliders = false;
    mode = 'challenge'; flipView = false; mySeat = 0; roomCode = null; activeOtp = null; activePrize = 2000; watchCount = 0;
    const cleanName = ($('playerNameInput').value || prefs.name || 'Champion').trim().slice(0, 20) || 'Champion';
    prefs.name = cleanName; savePrefs();
    match = Engine.createTrickShotMatch(challengeId);
    players = [{ name: cleanName, strikerSkin: prefs.strikerSkin, avatar: prefs.avatar }, { name: `Par ${match.challenge.par}`, strikerSkin: 'ivory', avatar: 1 }];
    closeHomeScreen();
    $('lobbyModal').classList.add('hidden'); $('victoryModal').classList.add('hidden');
    updateHUD();
    showToast(`${match.challenge.name} — Par ${match.challenge.par}`);
  }

  function getLandmarkSvg(key) {
    switch (key) {
      case 'india': // Taj Mahal
        return `<svg viewBox="0 0 120 72" width="110" height="66"><rect x="18" y="46" width="84" height="18" rx="2" fill="#f7efe2"/><path d="M40 46 Q60 10 80 46Z" fill="#fffaf0" stroke="#c9b69a" stroke-width="1.5"/><rect x="59" y="12" width="2" height="10" fill="#d9a441"/><path d="M52 46 V36 A8 8 0 0 1 68 36 V46Z" fill="#9c7e62"/><rect x="20" y="20" width="6" height="44" fill="#f0e4d2"/><rect x="94" y="20" width="6" height="44" fill="#f0e4d2"/><circle cx="23" cy="20" r="4" fill="#fff8ea"/><circle cx="97" cy="20" r="4" fill="#fff8ea"/><rect x="10" y="62" width="100" height="6" rx="2" fill="#32a852"/></svg>`;
      case 'dubai': // Burj Al Arab sail
        return `<svg viewBox="0 0 120 72" width="110" height="66"><path d="M46 64 L46 8 Q84 22 86 64Z" fill="#2892d7" stroke="#b3e5ff" stroke-width="2"/><line x1="46" y1="8" x2="46" y2="64" stroke="#e0f4ff" stroke-width="3"/><line x1="46" y1="28" x2="77" y2="28" stroke="#9be2ff" stroke-width="1.5"/><line x1="46" y1="42" x2="83" y2="42" stroke="#9be2ff" stroke-width="1.5"/><line x1="46" y1="54" x2="85" y2="54" stroke="#9be2ff" stroke-width="1.5"/><rect x="14" y="62" width="92" height="6" rx="2" fill="#7c4dff"/></svg>`;
      case 'london': // Big Ben & London Eye
        return `<svg viewBox="0 0 120 72" width="110" height="66"><circle cx="78" cy="36" r="24" fill="none" stroke="#dce8ff" stroke-width="3"/><circle cx="78" cy="36" r="18" fill="none" stroke="#9bb8f0" stroke-width="1" stroke-dasharray="3 3"/><rect x="30" y="20" width="16" height="44" fill="#e6b95c" stroke="#6b4d12"/><polygon points="30,20 38,4 46,20" fill="#4f6d8a"/><circle cx="38" cy="30" r="5" fill="#fffdf5"/><rect x="12" y="62" width="96" height="6" rx="2" fill="#d32f2f"/></svg>`;
      case 'egypt': // Pyramids & Sun
        return `<svg viewBox="0 0 120 72" width="110" height="66"><circle cx="88" cy="22" r="11" fill="#ffd166" opacity="0.9"/><polygon points="14,62 46,18 78,62" fill="#e0a938"/><polygon points="46,18 78,62 60,62" fill="#b37f1c"/><polygon points="56,62 82,28 108,62" fill="#f2c45a"/><polygon points="82,28 108,62 94,62" fill="#bd8920"/><rect x="8" y="62" width="104" height="6" rx="2" fill="#a87018"/></svg>`;
      case 'singapore': // Marina Bay + Merlion arc
        return `<svg viewBox="0 0 120 72" width="110" height="66"><rect x="24" y="24" width="10" height="38" rx="2" fill="#b5dce0"/><rect x="42" y="24" width="10" height="38" rx="2" fill="#b5dce0"/><rect x="60" y="24" width="10" height="38" rx="2" fill="#b5dce0"/><path d="M18 22 Q48 16 80 20 L76 26 Q48 22 20 26Z" fill="#26d1c6"/><path d="M84 62 Q92 40 96 34 Q102 34 100 44 L98 62Z" fill="#fff"/><path d="M92 38 Q78 36 72 56" fill="none" stroke="#85f7ff" stroke-width="2.5" stroke-dasharray="3 2"/><rect x="10" y="62" width="100" height="6" rx="2" fill="#00a8a8"/></svg>`;
      case 'france': // Eiffel Tower
        return `<svg viewBox="0 0 120 72" width="110" height="66"><path d="M60 6 L64 26 L72 46 L86 62 L72 62 Q60 44 48 62 L34 62 L48 46 L56 26Z" fill="#f0d9b5" stroke="#8a6c40" stroke-width="1.5"/><line x1="48" y1="42" x2="72" y2="42" stroke="#8a6c40" stroke-width="2.5"/><line x1="54" y1="26" x2="66" y2="26" stroke="#8a6c40" stroke-width="2"/><rect x="12" y="62" width="96" height="6" rx="2" fill="#1b9aaa"/></svg>`;
      default: // USA Statue of Liberty silhouette
        return `<svg viewBox="0 0 120 72" width="110" height="66"><circle cx="44" cy="14" r="5" fill="#ffd166"/><rect x="42" y="18" width="4" height="16" fill="#52c4a8"/><rect x="48" y="28" width="24" height="34" rx="4" fill="#60cfb4"/><polygon points="60,12 52,26 68,26" fill="#4fb89e"/><circle cx="60" cy="30" r="6" fill="#60cfb4"/><rect x="14" y="62" width="92" height="6" rx="2" fill="#c93038"/></svg>`;
    }
  }

  function renderWorldModal() {
    updateHomeHeader();
    const grid = $('worldArenaGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const ids = Engine.WORLD_TOUR_IDS || ['mumbai', 'dubai', 'london', 'egypt', 'singapore', 'france', 'usa'];
    ids.forEach((id) => {
      const a = Engine.getArena(id);
      const card = document.createElement('div');
      card.className = 'world-card' + (prefs.arenaId === a.id ? ' active' : '');
      card.innerHTML = `
        <div class="world-svg-wrap">${getLandmarkSvg(a.landmark)}</div>
        <div class="world-ribbon" style="background:${a.bannerGrad || 'linear-gradient(90deg,#169c46,#54d432)'};">${escapeHtml(a.country || a.name)}</div>
        <div class="world-prize-row">🪙 Prize: ${Number(a.prizePool || 2000).toLocaleString()}</div>
      `;
      const row = document.createElement('div');
      row.className = 'world-btn-row';
      const btnPlay = document.createElement('button');
      btnPlay.type = 'button';
      btnPlay.className = 'btn btn-primary btn-xs';
      btnPlay.textContent = '▶ Play 3D';
      btnPlay.addEventListener('click', () => {
        prefs.arenaId = a.id;
        savePrefs();
        buildPickers();
        startLocalMatch('ai');
      });
      const btnOnline = document.createElement('button');
      btnOnline.type = 'button';
      btnOnline.className = 'btn btn-players btn-xs';
      btnOnline.textContent = '⚡ Online';
      btnOnline.addEventListener('click', () => {
        prefs.arenaId = a.id;
        savePrefs();
        buildPickers();
        $('worldModal').classList.add('hidden');
        closeHomeScreen();
        if (wsOpen) {
          wsSend({ type: 'HELLO', name: prefs.name, avatar: prefs.avatar, lvl: 12, strikerSkin: prefs.strikerSkin });
          wsSend({ type: 'QUEUE_JOIN', ruleMode: prefs.ruleMode, arenaId: a.id, matchFormat: prefs.matchFormat, shotTimes: [prefs.shotTimeP0, prefs.shotTimeP1] });
          showToast(`Searching ${a.country} online…`);
        } else {
          $('lobbyModal').classList.remove('hidden');
          showToast('Connect LAN/server or play offline 3D!');
        }
      });
      row.appendChild(btnPlay);
      row.appendChild(btnOnline);
      card.appendChild(row);
      grid.appendChild(card);
    });
  }

  function renderShopModal(tab) {
    if (tab) activeShopTab = tab;
    const seg = $('shopTabSeg');
    if (seg) {
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.tab === activeShopTab));
    }
    const body = $('shopTabBody');
    if (!body) return;
    body.innerHTML = '';

    if (activeShopTab === 'strikers') {
      const grid = document.createElement('div');
      grid.className = 'shop-grid';
      Engine.STRIKER_SKINS.forEach((s) => {
        const isEq = prefs.strikerSkin === s.id;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'shop-card' + (isEq ? ' active' : '');
        card.innerHTML = `
          <div class="skin-disc" style="width:42px;height:42px;background:radial-gradient(circle at 35% 30%,${s.shine},${s.body});border:4px solid ${s.rim};box-shadow:0 0 12px ${s.ring};"></div>
          <strong style="font-size:0.82rem;color:var(--ivory);">${escapeHtml(s.name)}</strong>
          <span style="font-size:0.7rem;color:var(--brass-bright);">${isEq ? '✓ Equipped' : 'Tap to Equip'}</span>
        `;
        card.addEventListener('click', () => {
          prefs.strikerSkin = s.id; savePrefs();
          if (players[mySeat]) players[mySeat].strikerSkin = s.id;
          applyThemeVars(); buildPickers(); renderShopModal('strikers');
          showToast(`Striker: ${s.name}`);
        });
        grid.appendChild(card);
      });
      body.appendChild(grid);
    } else if (activeShopTab === 'pucks') {
      const grid = document.createElement('div');
      grid.className = 'shop-grid';
      (Engine.PUCK_SKINS || []).forEach((ps) => {
        const isEq = prefs.puckSkin === ps.id;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'shop-card' + (isEq ? ' active' : '');
        card.innerHTML = `
          <div class="shop-puck-preview">
            <i style="background:${ps.swatchWhite};"></i>
            <i style="background:${ps.swatchBlack};"></i>
            <i style="background:${ps.swatchQueen};"></i>
          </div>
          <strong style="font-size:0.82rem;color:var(--ivory);">${escapeHtml(ps.name)}</strong>
          <span style="font-size:0.7rem;color:var(--brass-bright);">${isEq ? '✓ Equipped' : 'Tap to Equip'}</span>
        `;
        card.addEventListener('click', () => {
          prefs.puckSkin = ps.id; savePrefs(); renderShopModal('pucks');
          showToast(`Pucks: ${ps.name}`);
        });
        grid.appendChild(card);
      });
      body.appendChild(grid);
    } else {
      const grid = document.createElement('div');
      grid.className = 'shop-avatar-grid';
      (Engine.AVATARS || ['👑']).forEach((em, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'shop-avatar-btn' + (prefs.avatar === idx ? ' active' : '');
        btn.textContent = em;
        btn.addEventListener('click', () => {
          prefs.avatar = idx; savePrefs(); updateHUD(); renderShopModal('avatars');
          showToast(`Avatar updated: ${em}`);
        });
        grid.appendChild(btn);
      });
      body.appendChild(grid);
    }
  }

  // ---------- WebSocket Multiplayer ----------
  function getTargetWsUrl() {
    if (customWsUrl && /^wss?:\/\//i.test(customWsUrl)) return customWsUrl;
    if (IS_ANDROID_APP) return DEFAULT_CLOUD_WS_URL;
    return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;
  }

  function connectWS(overrideUrl) {
    if (overrideUrl) {
      customWsUrl = overrideUrl.trim(); prefs.lanServerUrl = customWsUrl; savePrefs();
      if (ws) { try { ws.close(); } catch (_) {} ws = null; }
    }
    const url = getTargetWsUrl();
    if (!url) { $('netStatusDot').classList.remove('online'); $('netStatusText').textContent = 'Offline App'; return; }
    if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
    try { ws = new WebSocket(url); } catch (_) { return; }

    ws.addEventListener('open', () => {
      wsOpen = true;
      $('netStatusDot').classList.add('online');
      $('netStatusText').textContent = IS_ANDROID_APP ? 'LAN Online' : 'Server Online';
      updateAdminServerRow();
      wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => { if (wsOpen) wsSend({ type: 'PING', t: Date.now() }); }, 4500);
      wsSend({ type: 'PING', t: Date.now() });
      if (pendingDeepOtp) {
        const otp = pendingDeepOtp; pendingDeepOtp = null;
        wsSend({ type: 'OTP_JOIN', otp });
        showToast(`Joining OTP ${formatOtp(otp)}…`);
      } else if (pendingDeepJoin) {
        const c = pendingDeepJoin; pendingDeepJoin = null;
        wsSend({ type: 'ROOM_JOIN', code: c });
        showToast(`Joining room ${c}…`);
      }
      updateHUD();
    });

    ws.addEventListener('message', (ev) => {
      try { handleWSMessage(JSON.parse(ev.data)); } catch (_) {}
    });

    ws.addEventListener('close', () => {
      wsOpen = false;
      setAdminViewUnlocked(false);
      updateAdminServerRow();
      $('netStatusDot').classList.remove('online');
      $('netStatusText').textContent = IS_ANDROID_APP ? 'Offline App' : 'Offline Play';
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      updateHUD();
      if (!IS_ANDROID_APP) setTimeout(() => connectWS(), 3500);
    });
  }

  function wsSend(obj) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); }

  function handleWSMessage(msg) {
    switch (msg.type) {
      case 'PONG':
        if (typeof msg.t === 'number') {
          rttMs = Math.max(1, Date.now() - msg.t);
          $('metaRttRow').classList.remove('hidden'); $('metaRtt').textContent = `${rttMs} ms`;
        }
        break;
      case 'ROOM_CREATED':
        roomCode = msg.code; activeOtp = null; activePrize = 2000; reconnectToken = msg.reconnectToken; mySeat = 0; mode = 'online';
        tournamentActive = false; activeChallengeId = null; flipView = false; waitingForFriend = true;
        applyRoomMeta(msg);
        $('lobbyModal').classList.add('hidden');
        addChatLine('', `Private room ${roomCode} (${Engine.getMatchFormat(matchFormat).label}, ${formatShotSummary(shotTimes)}) created! Share on WhatsApp to invite your friend.`, true);
        if (pendingAutoWhatsApp) {
          pendingAutoWhatsApp = false;
          shareRoomOnWhatsApp();
        }
        openShareModal('room');
        updateHUD();
        break;
      case 'ADMIN_AUTH_OK':
        adminPasses = msg.passes || [];
        setAdminViewUnlocked(true);
        if ($('adminPinInput')) $('adminPinInput').value = '';
        if ($('adminStatsText')) $('adminStatsText').innerHTML = `Online: <strong>${msg.onlinePlayers || 0}</strong> · Rooms: <strong>${msg.activeRooms || 0}</strong>`;
        renderAdminOtpList();
        showToast('🔐 Admin unlocked!');
        break;
      case 'ADMIN_PIN_UPDATED':
        if ($('adminNewPinInput')) $('adminNewPinInput').value = '';
        showToast(msg.message || 'Admin PIN updated');
        break;
      case 'ADMIN_OTP_CREATED':
        adminPasses = msg.passes || adminPasses;
        renderAdminOtpCard(msg.pass);
        renderAdminOtpList();
        if (msg.pass && msg.pass.hostPlays) {
          roomCode = msg.pass.code;
          activeOtp = msg.pass.otp;
          activePrize = msg.pass.prize || 2000;
          reconnectToken = msg.reconnectToken || reconnectToken;
          mySeat = 0;
          mode = 'online';
          waitingForFriend = true;
          tournamentActive = false;
          activeChallengeId = null;
          flipView = false;
          applyRoomMeta(msg.pass);
          updateHUD();
        }
        showToast(`🔑 OTP ${msg.pass ? formatOtp(msg.pass.otp) : ''} ready!`);
        break;
      case 'ADMIN_OTP_LIST':
        adminPasses = msg.passes || [];
        if ($('adminStatsText')) $('adminStatsText').innerHTML = `Online: <strong>${msg.onlinePlayers || 0}</strong> · Rooms: <strong>${msg.activeRooms || 0}</strong>`;
        if (selectedAdminPass) {
          const updated = adminPasses.find((p) => p.otp === selectedAdminPass.otp);
          if (updated) renderAdminOtpCard(updated);
        }
        renderAdminOtpList();
        break;
      case 'ADMIN_OTP_REVOKED':
        adminPasses = msg.passes || [];
        if (selectedAdminPass && selectedAdminPass.otp === msg.otp) {
          const updated = adminPasses.find((p) => p.otp === msg.otp);
          if (updated) renderAdminOtpCard(updated);
        }
        renderAdminOtpList();
        showToast(`OTP ${formatOtp(msg.otp)} revoked`);
        break;
      case 'OTP_WAITING':
        roomCode = msg.code;
        activeOtp = msg.otp;
        activePrize = msg.prize || 2000;
        if (msg.reconnectToken) reconnectToken = msg.reconnectToken;
        mySeat = typeof msg.seat === 'number' ? msg.seat : 0;
        mode = 'online';
        waitingForFriend = true;
        tournamentActive = false;
        activeChallengeId = null;
        flipView = false;
        applyRoomMeta(msg);
        $('lobbyModal').classList.add('hidden');
        $('adminModal').classList.add('hidden');
        updateHUD();
        addChatLine('', `Joined OTP ${formatOtp(msg.otp)} (${roomCode}). Waiting for opponent…`, true);
        showToast(`Joined OTP ${formatOtp(msg.otp)} — waiting for opponent…`);
        break;
      case 'QUEUE_STATUS':
        searchingQueue = msg.state === 'searching';
        $('queueBanner').classList.toggle('hidden', !searchingQueue);
        $('queueBannerText').textContent = searchingQueue ? `Searching ${Engine.getMatchFormat(msg.matchFormat).shortLabel} · ${msg.ruleMode} in ${Engine.getArena(msg.arenaId).name}…` : '';
        break;
      case 'MATCH_START':
      case 'MATCH_RESTORED':
        resetMatchState(); searchingQueue = false; tournamentActive = false; activeChallengeId = null;
        waitingForFriend = false; pendingIncomingChallenge = null; pendingOutgoingChallengeId = null;
        bothSideSliders = false;
        renderIncomingChallengeBar();
        closeHomeScreen();
        $('queueBanner').classList.add('hidden'); $('lobbyModal').classList.add('hidden');
        $('victoryModal').classList.add('hidden'); $('shareModal').classList.add('hidden');
        $('adminModal').classList.add('hidden');
        if ($('playersModal')) $('playersModal').classList.add('hidden');
        if ($('worldModal')) $('worldModal').classList.add('hidden');
        if ($('shopModal')) $('shopModal').classList.add('hidden');
        roomCode = msg.code;
        activeOtp = msg.otp || null;
        activePrize = msg.prize || 2000;
        if (msg.reconnectToken) reconnectToken = msg.reconnectToken;
        watchCount = msg.watchCount || 0;
        mode = msg.role === 'spectator' ? 'spectator' : 'online';
        mySeat = typeof msg.seat === 'number' ? msg.seat : -1;
        flipView = mode === 'online' && mySeat === 1;
        players = msg.players || players;
        applyRoomMeta(msg);
        match = new Engine.CarromMatch({ ruleMode: msg.ruleMode, arenaId: msg.arenaId, x2Pocket: msg.snapshot ? msg.snapshot.x2Pocket : 0 });
        if (msg.snapshot) match.loadSnapshot(msg.snapshot);
        boardCacheKey = ''; updateHUD();
        showSpeech('Good luck! 🤝');
        showToast(msg.type === 'MATCH_RESTORED' ? 'Reconnected!' : (activeOtp ? `OTP ${formatOtp(activeOtp)} live!` : `${Engine.getMatchFormat(matchFormat).label} started!`));
        break;
      case 'PLAYERS_LIST':
        onlinePlayersList = Array.isArray(msg.players) ? msg.players : [];
        if ($('playersOnlineCount')) $('playersOnlineCount').textContent = `${msg.totalOnline || onlinePlayersList.length} Online`;
        renderPlayersList();
        break;
      case 'CHALLENGE_SENT':
        pendingOutgoingChallengeId = msg.challengeId || null;
        showToast(`⚔️ Challenge sent to ${msg.targetName || 'player'}!`);
        break;
      case 'CHALLENGE_RECEIVED':
        pendingIncomingChallenge = msg;
        renderIncomingChallengeBar();
        AudioFX.playSlideTick();
        showToast(`⚔️ ${(msg.from && msg.from.name) || 'Player'} challenged you!`);
        break;
      case 'CHALLENGE_DECLINED':
        pendingOutgoingChallengeId = null;
        showToast(`${msg.byName || 'Player'} declined your challenge`);
        break;
      case 'CHALLENGE_EXPIRED':
        if (pendingIncomingChallenge && pendingIncomingChallenge.challengeId === msg.challengeId) {
          pendingIncomingChallenge = null;
          renderIncomingChallengeBar();
        }
        if (pendingOutgoingChallengeId === msg.challengeId) {
          pendingOutgoingChallengeId = null;
        }
        break;
      case 'CLOCK_SYNC':
        applyRoomMeta(msg);
        updateTurnTimerUI();
        break;
      case 'TURN_TIMEOUT':
        applyRoomMeta(msg);
        if (msg.snapshot) match.loadSnapshot(msg.snapshot);
        lockedAim = null; draggingAim = false; remoteAim = null;
        showToast(`⏱️ P${(msg.timedOutSeat || 0) + 1} timed out! Turn skipped`);
        updateHUD();
        break;
      case 'BOARD_OVER':
        applyRoomMeta(msg);
        if (msg.snapshot) match.loadSnapshot(msg.snapshot);
        showToast(`Round ${boardNum}${totalBoards > 1 ? '/' + totalBoards : ''} complete! Next round in 3s…`);
        updateHUD();
        break;
      case 'BOARD_START':
        applyRoomMeta(msg);
        trails.clear(); particles.length = 0; dropAnims.length = 0; floatTexts.length = 0;
        lockedAim = null; remoteAim = null;
        if (msg.snapshot) match.loadSnapshot(msg.snapshot);
        boardCacheKey = '';
        updateHUD();
        showToast(`Round ${boardNum}${totalBoards > 1 ? '/' + totalBoards : ''} — Break!`);
        break;
      case 'SLIDE':
        if (match.striker && match.phase === 'aim') match.striker.x = msg.x;
        break;
      case 'AIM': remoteAim = msg.aiming ? msg : null; break;
      case 'STRIKE_STARTED':
        remoteAim = null; match.phase = 'simulating'; match.shotCount = msg.shotCount || match.shotCount;
        AudioFX.playClack((msg.power || 0.7) * 16); updateHUD();
        break;
      case 'PHYSICS_FRAME':
        if (Array.isArray(msg.frame)) {
          for (let i = 0; i < msg.frame.length && i < match.pieces.length; i++) {
            const f = msg.frame[i];
            match.pieces[i].x = f[0]; match.pieces[i].z = f[1]; match.pieces[i].state = f[2] === 1 ? 'active' : 'pocketed';
          }
        }
        triggerFXFromStep(msg.hits, msg.pockets);
        break;
      case 'TURN_STATE':
        applyRoomMeta(msg);
        if (msg.snapshot) match.loadSnapshot(msg.snapshot);
        handleTurnSettled(msg.summary);
        break;
      case 'MATCH_OVER':
        applyRoomMeta(msg);
        if (msg.snapshot) match.loadSnapshot(msg.snapshot);
        updateHUD(); showVictoryModal(msg.winner, msg.reason);
        break;
      case 'SPECTATOR_COUNT':
        watchCount = msg.watchCount || 0; $('metaWatchers').textContent = String(watchCount);
        break;
      case 'CHAT':
        addChatLine(msg.name, msg.text, false); showSpeech(`${msg.text}`);
        break;
      case 'EMOJI':
        showEmojiBubble(msg.emoji, msg.seat); addChatLine(msg.name, msg.emoji, false);
        break;
      case 'OPPONENT_DISCONNECTED': showToast('Opponent disconnected…'); break;
      case 'OPPONENT_RECONNECTED': showToast('Opponent reconnected!'); break;
      case 'ERROR': showToast(msg.message || 'Error'); break;
    }
  }

  // ---------- Pickers & Rankings ----------
  function buildChallengePicker() {
    const wrap = $('challengePicker'); if (!wrap) return;
    wrap.innerHTML = '';
    (Engine.TRICK_SHOTS || []).forEach((ch) => {
      const earned = Number(progress.challengeStars[ch.id]) || 0;
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'challenge-card';
      btn.innerHTML = `<div class="challenge-card-top"><span>${escapeHtml(ch.name)}</span><span class="challenge-stars">${'★'.repeat(earned)}${'☆'.repeat(3 - earned)}</span></div><div class="challenge-card-sub">${escapeHtml(Engine.getArena(ch.arenaId).name.split(' ')[0])} · Par ${ch.par} · Max ${ch.maxShots}</div>`;
      btn.addEventListener('click', () => startChallenge(ch.id));
      wrap.appendChild(btn);
    });
  }

  function buildPickers() {
    const aw = $('arenaPicker'); aw.innerHTML = '';
    Engine.ARENAS.forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'arena-swatch' + (prefs.arenaId === a.id ? ' active' : '');
      b.innerHTML = `<div class="swatch-chip" style="background:linear-gradient(135deg,${a.deckLight},${a.deckDark});border-color:${a.frameMid};"></div><span>${a.name.split(' ')[0]}</span>`;
      b.addEventListener('click', () => {
        prefs.arenaId = a.id; savePrefs();
        if (mode !== 'online' && mode !== 'spectator') { match.arenaId = a.id; boardCacheKey = ''; updateHUD(); }
        buildPickers();
      });
      aw.appendChild(b);
    });

    const sw = $('skinPicker'); sw.innerHTML = '';
    Engine.STRIKER_SKINS.forEach((s) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'skin-btn' + (prefs.strikerSkin === s.id ? ' active' : '');
      b.innerHTML = `<div class="skin-disc" style="background:radial-gradient(circle at 35% 30%,${s.shine},${s.body});border-color:${s.rim};"></div><span>${s.name.split(' ')[0]}</span>`;
      b.addEventListener('click', () => {
        prefs.strikerSkin = s.id; savePrefs();
        if (players[mySeat]) players[mySeat].strikerSkin = s.id;
        buildPickers();
      });
      sw.appendChild(b);
    });
    buildChallengePicker();
  }

  function bindSegmented(id, attr, key) {
    const el = $(id);
    el.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset[attr] === prefs[key]);
      btn.addEventListener('click', () => {
        prefs[key] = btn.dataset[attr]; savePrefs();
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
    $('localStatsSummary').innerHTML = `<span>Wins: <strong>${progress.matchesWon}</strong></span><span>Royal Cups: <strong>${progress.cupsWon} 🏆</strong></span><span>Stars: <strong>${getTotalChallengeStars()}/${Engine.TRICK_SHOTS.length * 3} ★</strong></span>`;
    const body = $('leaderboardBody');
    const render = (rows) => {
      body.innerHTML = '';
      rows.forEach((row) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td><strong>${row.rank}</strong></td><td>${escapeHtml(row.name)} <span style="color:var(--ivory-muted);font-size:0.72rem;">Lv.${row.lvl}</span></td><td style="color:var(--ivory-muted);">${escapeHtml(row.arena)}</td><td>${row.wins}</td><td style="color:var(--brass-bright);font-weight:700;">${row.trophies}</td>`;
        body.appendChild(tr);
      });
    };
    if (IS_ANDROID_APP) return render(OFFLINE_LEADERBOARD);
    try { const r = await fetch('/api/leaderboard'); const d = await r.json(); render(d.leaderboard || OFFLINE_LEADERBOARD); }
    catch (_) { render(OFFLINE_LEADERBOARD); }
  }

  const PRACTICE_BOTS = [
    { name: 'Vikram_Mumbai', arenaId: 'mumbai', diff: 'pro', lvl: 42 },
    { name: 'Priya_Striker', arenaId: 'jaipur', diff: 'casual', lvl: 39 },
    { name: 'Arjun_Queen', arenaId: 'delhi', diff: 'king', lvl: 36 },
    { name: 'Neha_Precision', arenaId: 'london', diff: 'pro', lvl: 33 },
    { name: 'Kabir_Gold', arenaId: 'dubai', diff: 'king', lvl: 30 }
  ];

  function renderIncomingChallengeBar() {
    const bar = $('incomingChallengeBar');
    if (!bar) return;
    if (!pendingIncomingChallenge) {
      bar.classList.add('hidden');
      return;
    }
    const ch = pendingIncomingChallenge;
    const fromName = (ch.from && ch.from.name) || 'Player';
    const fmtLabel = Engine.getMatchFormat(ch.matchFormat).shortLabel;
    const ruleLabel = ch.ruleMode === 'freestyle' ? 'Freestyle' : (ch.ruleMode === 'disc' ? 'Disc Pool' : 'Classic');
    const arenaShort = Engine.getArena(ch.arenaId).name.split(' ')[0];
    if ($('incomingChallengeText')) {
      $('incomingChallengeText').textContent = `${fromName} challenges you · ${ruleLabel} · ${fmtLabel} · ${formatShotSummary(ch.shotTimes)} (${arenaShort})`;
    }
    bar.classList.remove('hidden');
  }

  function renderPracticeBots(q) {
    const wrap = $('practiceBotsList');
    if (!wrap) return;
    wrap.innerHTML = '';
    const filtered = PRACTICE_BOTS.filter((b) => !q || b.name.toLowerCase().includes(q) || b.arenaId.toLowerCase().includes(q) || b.diff.toLowerCase().includes(q));
    if (!filtered.length) {
      wrap.innerHTML = '<div class="players-empty-box">No practice challengers match your search.</div>';
      return;
    }
    filtered.forEach((b) => {
      const card = document.createElement('div');
      card.className = 'player-row-card';
      const arenaName = Engine.getArena(b.arenaId).name;
      card.innerHTML = `
        <div class="player-row-left">
          <div class="player-row-avatar">${escapeHtml(b.name.slice(0, 1).toUpperCase())}</div>
          <div class="player-row-meta">
            <div class="player-row-name">${escapeHtml(b.name)} <span class="player-bot-tag">AI Bot</span></div>
            <div class="player-row-sub">Lv.${b.lvl} · ${escapeHtml(arenaName)} · ${escapeHtml(b.diff.toUpperCase())}</div>
          </div>
        </div>
      `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary btn-xs';
      btn.textContent = '🎮 Play';
      btn.addEventListener('click', () => {
        prefs.aiDiff = b.diff;
        prefs.arenaId = b.arenaId;
        savePrefs();
        buildPickers();
        bindSegmented('aiDiffSeg', 'diff', 'aiDiff');
        startLocalMatch('ai');
      });
      card.appendChild(btn);
      wrap.appendChild(card);
    });
  }

  function renderPlayersList() {
    const wrap = $('playersList');
    if (!wrap) return;
    const q = (($('playerSearchInput') && $('playerSearchInput').value) || '').trim().toLowerCase();
    renderPracticeBots(q);

    if (!wsOpen) {
      if ($('playersOnlineCount')) $('playersOnlineCount').textContent = 'Offline';
      wrap.innerHTML = '<div class="players-empty-box">Offline mode — connect to the multiplayer server to search &amp; challenge live players, or play a Practice Challenger below!</div>';
      return;
    }

    const filtered = onlinePlayersList.filter((p) => {
      if (q && !String(p.name || '').toLowerCase().includes(q) && !String(p.id || '').toLowerCase().includes(q)) return false;
      if (playerFilter === 'available') return p.status === 'online' || p.status === 'searching';
      if (playerFilter === 'in_match') return p.status === 'in_match';
      return true;
    });

    if (!filtered.length) {
      wrap.innerHTML = `<div class="players-empty-box">${q ? `No online players found matching "${escapeHtml(q)}".` : 'No other live players match this filter right now.'}</div>`;
      return;
    }

    wrap.innerHTML = '';
    const statusLabel = { online: 'Online', searching: 'Searching', waiting: 'Waiting', in_match: 'In Match' };
    filtered.forEach((p) => {
      const card = document.createElement('div');
      card.className = 'player-row-card';
      const stText = statusLabel[p.status] || 'Online';
      card.innerHTML = `
        <div class="player-row-left">
          <div class="player-row-avatar">${escapeHtml((p.name || 'P').slice(0, 1).toUpperCase())}</div>
          <div class="player-row-meta">
            <div class="player-row-name">${escapeHtml(p.name)}${p.isSelf ? ' <span class="player-bot-tag">You</span>' : ''}</div>
            <div class="player-row-sub">
              <span class="player-status-dot ${escapeHtml(p.status)}"></span>
              <span>${escapeHtml(stText)} · Lv.${p.lvl || 1}</span>
            </div>
          </div>
        </div>
      `;
      if (!p.isSelf) {
        if (p.status === 'online' || p.status === 'searching') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-players btn-xs';
          btn.textContent = '⚔️ Challenge';
          btn.addEventListener('click', () => {
            prefs.name = ($('playerNameInput').value || prefs.name || 'Champion').trim().slice(0, 20) || 'Champion';
            savePrefs();
            wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
            wsSend({
              type: 'CHALLENGE_PLAYER',
              targetId: p.id,
              ruleMode: prefs.ruleMode,
              arenaId: prefs.arenaId,
              matchFormat: prefs.matchFormat,
              shotTimes: [prefs.shotTimeP0, prefs.shotTimeP1]
            });
          });
          card.appendChild(btn);
        } else if (p.status === 'in_match' && p.roomCode) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-cup btn-xs';
          btn.textContent = '👁️ Watch';
          btn.addEventListener('click', () => {
            wsSend({ type: 'ROOM_JOIN', code: p.roomCode });
          });
          card.appendChild(btn);
        }
      }
      wrap.appendChild(card);
    });
  }

  function requestPlayersList() {
    const q = (($('playerSearchInput') && $('playerSearchInput').value) || '').trim();
    if ($('playersChallengeMeta')) {
      const ruleLabel = prefs.ruleMode === 'freestyle' ? 'Freestyle' : (prefs.ruleMode === 'disc' ? 'Disc Pool' : 'Classic');
      const fmtLabel = Engine.getMatchFormat(prefs.matchFormat).shortLabel;
      $('playersChallengeMeta').textContent = `${ruleLabel} · ${fmtLabel} · ${formatShotSummary([prefs.shotTimeP0, prefs.shotTimeP1])}`;
    }
    if (wsOpen) {
      wsSend({ type: 'PLAYERS_LIST', query: q });
    }
    renderPlayersList();
  }

  function openPlayersModal() {
    $('lobbyModal').classList.add('hidden');
    if ($('playersModal')) $('playersModal').classList.remove('hidden');
    if (wsOpen) {
      prefs.name = ($('playerNameInput').value || prefs.name || 'Champion').trim().slice(0, 20) || 'Champion';
      savePrefs();
      wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
    }
    requestPlayersList();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  window.CarromHandleBack = function () {
    const modals = ['shopModal', 'worldModal', 'playersModal', 'adminModal', 'shareModal', 'victoryModal', 'leaderboardModal', 'lobbyModal'];
    for (let i = 0; i < modals.length; i++) {
      const m = $(modals[i]);
      if (m && !m.classList.contains('hidden')) { m.classList.add('hidden'); return true; }
    }
    const hs = $('homeScreen');
    if (hs && hs.classList.contains('hidden')) {
      openHomeScreen();
      return true;
    }
    return false;
  };

  function bindUI() {
    $('playerNameInput').value = prefs.name;
    if ($('player2NameInput')) $('player2NameInput').value = prefs.player2Name || 'Player 2';
    bindSegmented('ruleModeSeg', 'rule', 'ruleMode');
    bindSegmented('aiDiffSeg', 'diff', 'aiDiff');
    buildPickers();

    if (IS_ANDROID_APP) {
      if ($('btnDownloadApk')) $('btnDownloadApk').classList.add('hidden');
      if ($('btnHomeDownloadApk')) $('btnHomeDownloadApk').classList.add('hidden');
      if ($('btnLobbyDownloadApk')) $('btnLobbyDownloadApk').classList.add('hidden');
      if ($('lanServerRow')) $('lanServerRow').classList.remove('hidden');
      if ($('lanServerInput')) $('lanServerInput').value = customWsUrl;
      $('netStatusText').textContent = 'Offline App';
    } else if ($('btnLobbyDownloadApk')) {
      $('btnLobbyDownloadApk').classList.remove('hidden');
    }

    // Deep-links ?otp=482917 and ?join=CKxxxx
    try {
      const params = new URLSearchParams(location.search);
      const otpParam = params.get('otp');
      if (otpParam && /^\d{6}$/.test(otpParam.trim())) {
        pendingDeepOtp = otpParam.trim();
        if ($('joinOtpInput')) $('joinOtpInput').value = pendingDeepOtp;
      }
      const j = params.get('join');
      if (j && /^CK[A-Z0-9]{4}$/i.test(j.trim())) {
        pendingDeepJoin = j.trim().toUpperCase();
        $('joinCodeInput').value = pendingDeepJoin;
      }
    } catch (_) {}

    $('btnMute').textContent = AudioFX.isMuted() ? '🔇' : '🔊';
    $('btnMute').addEventListener('click', () => { $('btnMute').textContent = AudioFX.toggleMute() ? '🔇' : '🔊'; });

    // Match Format (Single, 4 Rounds, 6 Rounds, 10 Min, 15 Min)
    const fmtSeg = $('matchFormatSeg');
    if (fmtSeg) {
      fmtSeg.querySelectorAll('button').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.format === prefs.matchFormat);
        btn.addEventListener('click', () => {
          prefs.matchFormat = btn.dataset.format;
          savePrefs();
          fmtSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
        });
      });
    }

    // Individual 2-Player Shot Timer controls (default 5s each)
    const syncShotTimerControls = () => {
      if ($('shotTimeP0Select')) $('shotTimeP0Select').value = String(prefs.shotTimeP0);
      if ($('shotTimeP1Select')) $('shotTimeP1Select').value = String(prefs.shotTimeP1);
      const presetEl = $('shotPresetSeg');
      if (presetEl) {
        const same = prefs.shotTimeP0 === prefs.shotTimeP1;
        presetEl.querySelectorAll('button').forEach((b) => {
          b.classList.toggle('active', same && Number(b.dataset.sec) === prefs.shotTimeP0);
        });
      }
    };
    syncShotTimerControls();
    if ($('shotPresetSeg')) {
      $('shotPresetSeg').querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sec = Number(btn.dataset.sec) || 0;
          prefs.shotTimeP0 = sec;
          prefs.shotTimeP1 = sec;
          savePrefs();
          syncShotTimerControls();
        });
      });
    }
    if ($('shotTimeP0Select')) {
      $('shotTimeP0Select').addEventListener('change', () => {
        prefs.shotTimeP0 = Number($('shotTimeP0Select').value) || 0;
        savePrefs();
        syncShotTimerControls();
      });
    }
    if ($('shotTimeP1Select')) {
      $('shotTimeP1Select').addEventListener('change', () => {
        prefs.shotTimeP1 = Number($('shotTimeP1Select').value) || 0;
        savePrefs();
        syncShotTimerControls();
      });
    }

    $('btnOpenLobby').addEventListener('click', () => { buildChallengePicker(); syncShotTimerControls(); $('lobbyModal').classList.remove('hidden'); });
    $('btnCloseLobby').addEventListener('click', () => $('lobbyModal').classList.add('hidden'));
    $('btnLeaderboard').addEventListener('click', openLeaderboard);
    $('btnCloseLb').addEventListener('click', () => $('leaderboardModal').classList.add('hidden'));

    // Tool Pill buttons & STRIKE! button
    $('btnToggle3D').addEventListener('click', () => {
      prefs.view3D = !prefs.view3D; savePrefs(); boardCacheKey = ''; updateHUD();
      showToast(prefs.view3D ? '🎥 3D Royal View' : '🗺️ 2D Top View');
    });
    $('btnPowerShot').addEventListener('click', () => {
      if (powerCharges <= 0) return showToast('No Power Shot charge left');
      powerArmed = !powerArmed; updateHUD();
      showToast(powerArmed ? '⚡ Power Shot armed (1.22× speed)!' : 'Power Shot disarmed');
    });
    $('btnBankAim').addEventListener('click', () => {
      prefs.bankAim = !prefs.bankAim; savePrefs(); updateHUD();
      showToast(prefs.bankAim ? '🎯 Bank Aim preview ON' : 'Bank Aim preview OFF');
    });
    if ($('btnFlipBoard')) {
      $('btnFlipBoard').addEventListener('click', () => {
        flipView = !flipView; boardCacheKey = ''; updateHUD();
        showToast(flipView ? '🔄 Board flipped' : '🔄 Default view');
      });
    }
    if ($('btnBothSliders')) {
      $('btnBothSliders').addEventListener('click', () => {
        bothSideSliders = !bothSideSliders;
        updateHUD();
        showToast(bothSideSliders ? '↕️ Top & Bottom sliders ON' : 'Bottom slider only');
      });
    }
    if ($('btnPauseTimer')) {
      $('btnPauseTimer').addEventListener('click', () => {
        if (mode !== 'ai' && mode !== 'local') return;
        localPaused = !localPaused;
        updateHUD();
        showToast(localPaused ? '⏸️ Timer paused' : '▶️ Timer resumed');
        if (!localPaused && mode === 'ai' && match.turn === 1 && match.phase === 'aim') scheduleAITurn();
      });
    }
    $('btnUndoShot').addEventListener('click', () => {
      if (!undoStack || (mode !== 'ai' && mode !== 'challenge')) return;
      if (aiTimer) clearTimeout(aiTimer); aiSlideAnim = null; remoteAim = null;
      match.loadSnapshot(undoStack.snapshot);
      if (undoStack.challenge) match.challenge = undoStack.challenge;
      powerCharges = undoStack.powerCharges; powerArmed = false; undoStack = null;
      trails.clear(); turnTimerSec = shotTimes[match.turn] || 0; turnTimerAcc = 0;
      updateHUD(); showToast('↩️ Shot undone!');
    });
    const triggerStrikeButton = () => {
      AudioFX.unlock();
      if (!canLocalControl()) return;
      if (lockedAim) fireStrike(lockedAim.dx, lockedAim.dz, lockedAim.power);
      else fireStrike(0.06, match.turn === 0 ? -1 : 1, 0.88);
    };
    $('btnStrikeNow').addEventListener('click', triggerStrikeButton);
    if ($('btnStrikeTop')) $('btnStrikeTop').addEventListener('click', triggerStrikeButton);

    // Share Suite & Direct WhatsApp Private Room buttons
    const openShareApk = () => openShareModal(roomCode ? 'room' : 'apk');
    $('btnOpenShare').addEventListener('click', openShareApk);
    $('btnShareQuick').addEventListener('click', openShareApk);
    $('btnInviteRoom').addEventListener('click', () => openShareModal('room'));
    if ($('btnRoomWhatsApp')) $('btnRoomWhatsApp').addEventListener('click', shareRoomOnWhatsApp);
    if ($('btnWaitWhatsApp')) $('btnWaitWhatsApp').addEventListener('click', shareRoomOnWhatsApp);
    if ($('btnWaitQr')) $('btnWaitQr').addEventListener('click', () => openShareModal('room'));
    if ($('btnWaitCopy')) {
      $('btnWaitCopy').addEventListener('click', () => {
        if (!roomCode) return;
        const txt = getShareText('room');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(() => showToast('Private room link copied!')).catch(() => showToast('Ready to copy'));
        }
      });
    }
    $('btnVictoryShare').addEventListener('click', () => openShareModal('apk'));
    $('btnCloseShare').addEventListener('click', () => $('shareModal').classList.add('hidden'));
    $('tabShareApk').addEventListener('click', () => renderShareModal('apk'));
    $('tabShareRoom').addEventListener('click', () => renderShareModal('room'));

    $('btnShareNative').addEventListener('click', async () => {
      const txt = getShareText(activeShareTab);
      if (window.AndroidBridge && typeof window.AndroidBridge.shareText === 'function') {
        window.AndroidBridge.shareText('Carrom King 3D', txt); return;
      }
      if (navigator.share) {
        try { await navigator.share({ title: 'Carrom King 3D', text: txt }); return; } catch (_) {}
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => showToast('Invite copied!')).catch(() => {});
      }
    });
    $('btnShareWhatsApp').addEventListener('click', () => {
      const txt = getShareText(activeShareTab);
      if (window.AndroidBridge && typeof window.AndroidBridge.shareToWhatsApp === 'function') {
        window.AndroidBridge.shareToWhatsApp(txt); return;
      }
      window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
    });
    $('btnShareCopy').addEventListener('click', () => {
      const txt = getShareText(activeShareTab);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => showToast('Copied invite & APK link!')).catch(() => showToast('Ready to copy'));
      } else {
        $('shareMessageBox').select(); document.execCommand('copy'); showToast('Copied!');
      }
    });
    $('btnShareCard').addEventListener('click', generateAndShareScoreCard);

    $('btnFocusChat').addEventListener('click', () => {
      const inp = $('chatInput');
      if (inp) { inp.scrollIntoView({ behavior: 'smooth', block: 'center' }); inp.focus(); }
    });

    $('btnStartAI').addEventListener('click', () => startLocalMatch('ai'));
    $('btnStartLocal').addEventListener('click', () => startLocalMatch('local'));
    $('btnStartTournament').addEventListener('click', () => startTournament(1));
    $('btnRetryChallenge').addEventListener('click', () => { if (activeChallengeId) startChallenge(activeChallengeId); });
    $('btnQuickRestart').addEventListener('click', () => {
      if (mode === 'practice') startPracticeMode(prefs.arenaId);
      else if (mode === 'challenge' && activeChallengeId) startChallenge(activeChallengeId);
      else if (tournamentActive) startTournament(tournamentRound);
      else if (mode === 'ai' || mode === 'local') startLocalMatch(mode);
    });
    $('btnLeaveOrForfeit').addEventListener('click', () => {
      if (mode === 'online' && !waitingForFriend && match.phase !== 'gameover') wsSend({ type: 'FORFEIT' });
      else {
        if (mode === 'online' && waitingForFriend) wsSend({ type: 'ROOM_LEAVE' });
        waitingForFriend = false;
        buildChallengePicker();
        $('lobbyModal').classList.remove('hidden');
      }
    });
    $('btnRematch').addEventListener('click', () => {
      const act = $('btnRematch').dataset.action || 'rematch';
      if (act === 'next-challenge') {
        const idx = Engine.TRICK_SHOTS.findIndex((c) => c.id === activeChallengeId);
        startChallenge((Engine.TRICK_SHOTS[idx + 1] || Engine.TRICK_SHOTS[0]).id);
      } else if (act === 'retry-challenge') startChallenge(activeChallengeId);
      else if (act === 'next-round') startTournament(tournamentRound + 1);
      else if (act === 'retry-round') startTournament(tournamentRound);
      else if (act === 'new-cup') startTournament(1);
      else if (mode === 'online') { wsSend({ type: 'REMATCH' }); showToast('Rematch requested!'); }
      else startLocalMatch(mode);
    });
    $('btnVictoryLobby').addEventListener('click', () => {
      $('victoryModal').classList.add('hidden'); buildChallengePicker(); $('lobbyModal').classList.remove('hidden');
    });

    if ($('btnConnectLan')) {
      $('btnConnectLan').addEventListener('click', () => {
        const u = ($('lanServerInput').value || '').trim();
        if (!/^wss?:\/\//i.test(u)) return showToast('Enter ws://host:port/ws');
        connectWS(u); showToast('Connecting to LAN server…');
      });
    }
    $('btnQueueJoin').addEventListener('click', () => {
      if (!wsOpen) return showToast(IS_ANDROID_APP ? 'Connect LAN server first' : 'Connecting…');
      prefs.name = ($('playerNameInput').value || 'Champion').trim().slice(0, 20) || 'Champion'; savePrefs();
      wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
      wsSend({
        type: 'QUEUE_JOIN',
        ruleMode: prefs.ruleMode,
        arenaId: prefs.arenaId,
        matchFormat: prefs.matchFormat,
        shotTimes: [prefs.shotTimeP0, prefs.shotTimeP1]
      });
    });
    $('btnCancelQueue').addEventListener('click', () => wsSend({ type: 'QUEUE_LEAVE' }));

    const createPrivateRoomWithOptions = (autoWA) => {
      if (!wsOpen) return showToast(IS_ANDROID_APP ? 'Connect LAN server first' : 'Connecting…');
      pendingAutoWhatsApp = !!autoWA;
      prefs.name = ($('playerNameInput').value || 'Champion').trim().slice(0, 20) || 'Champion'; savePrefs();
      wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
      wsSend({
        type: 'ROOM_CREATE',
        ruleMode: prefs.ruleMode,
        arenaId: prefs.arenaId,
        matchFormat: prefs.matchFormat,
        shotTimes: [prefs.shotTimeP0, prefs.shotTimeP1]
      });
    };
    $('btnCreateRoom').addEventListener('click', () => createPrivateRoomWithOptions(false));
    if ($('btnCreateRoomWA')) $('btnCreateRoomWA').addEventListener('click', () => createPrivateRoomWithOptions(true));

    $('btnJoinRoom').addEventListener('click', () => {
      if (!wsOpen) return showToast(IS_ANDROID_APP ? 'Connect LAN server first' : 'Connecting…');
      const raw = $('joinCodeInput').value;
      const maybeCode = extractRoomCode(raw);
      if (/^CK[A-Z0-9]{4}$/i.test(maybeCode)) {
        $('joinCodeInput').value = maybeCode;
        prefs.name = ($('playerNameInput').value || 'Champion').trim().slice(0, 20) || 'Champion'; savePrefs();
        wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
        wsSend({ type: 'ROOM_JOIN', code: maybeCode });
        return;
      }
      const maybeOtp = extractOtpCode(raw);
      if (maybeOtp) {
        if ($('joinOtpInput')) $('joinOtpInput').value = maybeOtp;
        prefs.name = ($('playerNameInput').value || 'Champion').trim().slice(0, 20) || 'Champion'; savePrefs();
        wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
        wsSend({ type: 'OTP_JOIN', otp: maybeOtp });
        return;
      }
      showToast('Enter a room code (CKxxxx) or 6-digit OTP');
    });

    const submitOtpJoin = () => {
      if (!wsOpen) return showToast(IS_ANDROID_APP ? 'Connect LAN server first' : 'Connecting…');
      const otp = extractOtpCode($('joinOtpInput').value);
      if (!otp) return showToast('Enter a valid 6-digit Game OTP');
      $('joinOtpInput').value = otp;
      prefs.name = ($('playerNameInput').value || 'Champion').trim().slice(0, 20) || 'Champion'; savePrefs();
      wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
      wsSend({ type: 'OTP_JOIN', otp });
    };
    if ($('btnJoinOtp')) $('btnJoinOtp').addEventListener('click', submitOtpJoin);
    if ($('joinOtpInput')) {
      $('joinOtpInput').addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); submitOtpJoin(); }
      });
    }

    $('btnCopyRoom').addEventListener('click', () => {
      const txt = activeOtp ? activeOtp : roomCode;
      if (txt && navigator.clipboard) {
        navigator.clipboard.writeText(txt).then(() => showToast(activeOtp ? `Copied OTP ${formatOtp(activeOtp)}` : `Copied ${roomCode}`)).catch(() => {});
      }
    });

    // Admin OTP Multiplayer Modal bindings
    if ($('btnOpenAdmin')) $('btnOpenAdmin').addEventListener('click', openAdminModal);
    if ($('btnLobbyAdmin')) $('btnLobbyAdmin').addEventListener('click', openAdminModal);
    if ($('btnCloseAdmin')) $('btnCloseAdmin').addEventListener('click', () => $('adminModal').classList.add('hidden'));
    if ($('btnAdminConnectLan')) {
      $('btnAdminConnectLan').addEventListener('click', () => {
        const u = ($('adminLanInput').value || '').trim();
        if (!/^wss?:\/\//i.test(u)) return showToast('Enter ws://host:port/ws');
        if ($('lanServerInput')) $('lanServerInput').value = u;
        connectWS(u);
        showToast('Connecting to LAN server…');
      });
    }
    const submitAdminUnlock = () => {
      if (!wsOpen) return showToast(IS_ANDROID_APP ? 'Connect multiplayer server first' : 'Connecting to server…');
      const pin = ($('adminPinInput').value || '').trim();
      if (!pin) return showToast('Enter Admin PIN');
      prefs.name = ($('playerNameInput').value || 'Champion').trim().slice(0, 20) || 'Champion'; savePrefs();
      wsSend({ type: 'HELLO', name: prefs.name, avatar: 0, lvl: 12, strikerSkin: prefs.strikerSkin });
      wsSend({ type: 'ADMIN_AUTH', pin });
    };
    if ($('btnAdminUnlock')) $('btnAdminUnlock').addEventListener('click', submitAdminUnlock);
    if ($('adminPinInput')) {
      $('adminPinInput').addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); submitAdminUnlock(); }
      });
    }
    if ($('btnAdminLock')) $('btnAdminLock').addEventListener('click', () => {
      setAdminViewUnlocked(false);
      showToast('Admin locked');
    });
    if ($('btnAdminRefresh')) $('btnAdminRefresh').addEventListener('click', () => {
      if (wsOpen && isAdminAuthed) wsSend({ type: 'ADMIN_LIST_OTPS' });
    });
    if ($('adminHostSeg')) {
      $('adminHostSeg').querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          adminHostPlays = btn.dataset.host === '1';
          $('adminHostSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
        });
      });
    }
    if ($('btnAdminCreateOtp')) {
      $('btnAdminCreateOtp').addEventListener('click', () => {
        if (!wsOpen || !isAdminAuthed) return showToast('Unlock Admin first');
        const shotSec = Number($('adminShotTimeSelect') ? $('adminShotTimeSelect').value : 5);
        wsSend({
          type: 'ADMIN_CREATE_OTP',
          ruleMode: $('adminRuleSelect').value,
          arenaId: $('adminArenaSelect').value,
          prize: Number($('adminPrizeSelect').value) || 2000,
          expiresMin: Number($('adminExpSelect').value) || 30,
          matchFormat: $('adminFormatSelect') ? $('adminFormatSelect').value : 'single',
          shotTimes: [shotSec, shotSec],
          hostPlays: adminHostPlays,
          allowSpectators: $('adminSpecCheck').checked
        });
      });
    }
    if ($('btnAdminShareWA')) {
      $('btnAdminShareWA').addEventListener('click', () => {
        if (!selectedAdminPass) return;
        const txt = getAdminOtpInviteText(selectedAdminPass);
        if (window.AndroidBridge && typeof window.AndroidBridge.shareToWhatsApp === 'function') {
          window.AndroidBridge.shareToWhatsApp(txt); return;
        }
        window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
      });
    }
    if ($('btnAdminShareNative')) {
      $('btnAdminShareNative').addEventListener('click', async () => {
        if (!selectedAdminPass) return;
        const txt = getAdminOtpInviteText(selectedAdminPass);
        if (window.AndroidBridge && typeof window.AndroidBridge.shareText === 'function') {
          window.AndroidBridge.shareText('Carrom King 3D OTP', txt); return;
        }
        if (navigator.share) {
          try { await navigator.share({ title: 'Carrom King 3D OTP', text: txt }); return; } catch (_) {}
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(() => showToast('OTP invite copied!')).catch(() => {});
        }
      });
    }
    if ($('btnAdminCopyOtp')) {
      $('btnAdminCopyOtp').addEventListener('click', () => {
        if (!selectedAdminPass) return;
        const txt = getAdminOtpInviteText(selectedAdminPass);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(() => showToast(`Copied OTP ${formatOtp(selectedAdminPass.otp)}!`)).catch(() => showToast('Ready to copy'));
        } else {
          $('adminOtpMsgBox').select(); document.execCommand('copy'); showToast('Copied OTP!');
        }
      });
    }
    if ($('btnAdminWatchRoom')) {
      $('btnAdminWatchRoom').addEventListener('click', () => {
        if (!selectedAdminPass || !wsOpen) return;
        wsSend({ type: 'ROOM_JOIN', code: selectedAdminPass.code });
      });
    }
    if ($('btnAdminSavePin')) {
      $('btnAdminSavePin').addEventListener('click', () => {
        if (!wsOpen || !isAdminAuthed) return;
        const newPin = ($('adminNewPinInput').value || '').trim();
        if (newPin.length < 4 || newPin.length > 12) return showToast('PIN must be 4–12 chars');
        wsSend({ type: 'ADMIN_SET_PIN', newPin });
      });
    }

    // Online Players Search Modal & Live Challenge bindings
    if ($('btnOpenPlayers')) $('btnOpenPlayers').addEventListener('click', openPlayersModal);
    if ($('btnLobbyPlayers')) $('btnLobbyPlayers').addEventListener('click', openPlayersModal);
    if ($('btnClosePlayers')) $('btnClosePlayers').addEventListener('click', () => $('playersModal').classList.add('hidden'));
    if ($('btnRefreshPlayers')) $('btnRefreshPlayers').addEventListener('click', requestPlayersList);
    if ($('playerSearchInput')) {
      let searchDebounce = null;
      $('playerSearchInput').addEventListener('input', () => {
        renderPlayersList();
        if (searchDebounce) clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => { if (wsOpen) wsSend({ type: 'PLAYERS_LIST', query: ($('playerSearchInput').value || '').trim() }); }, 160);
      });
    }
    if ($('playerFilterSeg')) {
      $('playerFilterSeg').querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          playerFilter = btn.dataset.filter || 'all';
          $('playerFilterSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
          renderPlayersList();
        });
      });
    }
    if ($('btnPlayersChangeFormat')) {
      $('btnPlayersChangeFormat').addEventListener('click', () => {
        $('playersModal').classList.add('hidden');
        $('lobbyModal').classList.remove('hidden');
      });
    }
    if ($('btnPlayersInviteWA')) {
      $('btnPlayersInviteWA').addEventListener('click', () => {
        if (wsOpen) {
          $('playersModal').classList.add('hidden');
          createPrivateRoomWithOptions(true);
        } else {
          openShareModal('apk');
        }
      });
    }
    if ($('btnAcceptChallenge')) {
      $('btnAcceptChallenge').addEventListener('click', () => {
        if (!pendingIncomingChallenge || !wsOpen) return;
        wsSend({ type: 'CHALLENGE_ACCEPT', challengeId: pendingIncomingChallenge.challengeId });
        pendingIncomingChallenge = null;
        renderIncomingChallengeBar();
      });
    }
    if ($('btnDeclineChallenge')) {
      $('btnDeclineChallenge').addEventListener('click', () => {
        if (!pendingIncomingChallenge || !wsOpen) return;
        wsSend({ type: 'CHALLENGE_DECLINE', challengeId: pendingIncomingChallenge.challengeId });
        pendingIncomingChallenge = null;
        renderIncomingChallengeBar();
      });
    }

    // v1.4.0 Home Hub, World Tour, Skins Shop & Practice Mode Hex Spawners
    const syncMuteIcons = () => {
      const ico = AudioFX.isMuted() ? '🔇' : '🔊';
      if ($('btnMute')) $('btnMute').textContent = ico;
      if ($('btnHomeMute')) $('btnHomeMute').textContent = ico;
    };
    syncMuteIcons();
    if ($('btnHomeMute')) {
      $('btnHomeMute').addEventListener('click', () => {
        AudioFX.toggleMute();
        syncMuteIcons();
      });
    }
    if ($('btnMute')) $('btnMute').addEventListener('click', () => setTimeout(syncMuteIcons, 0));

    if ($('btnGoHome')) $('btnGoHome').addEventListener('click', openHomeScreen);
    if ($('btnHomeProfile')) $('btnHomeProfile').addEventListener('click', () => { renderShopModal('avatars'); $('shopModal').classList.remove('hidden'); });
    if ($('btnClaimBonus')) {
      $('btnClaimBonus').addEventListener('click', () => {
        progress.coins = (Number(progress.coins) || 0) + 5000;
        saveProgress();
        updateHomeHeader();
        AudioFX.playQueenCover();
        haptic(30);
        showToast('🪙 +5,000 Free Coins added!');
      });
    }
    if ($('btnHomePlayNow')) $('btnHomePlayNow').addEventListener('click', () => startLocalMatch('ai'));
    if ($('btnHomeWorld')) $('btnHomeWorld').addEventListener('click', () => { renderWorldModal(); $('worldModal').classList.remove('hidden'); });
    if ($('btnHomeFriends')) $('btnHomeFriends').addEventListener('click', () => { buildChallengePicker(); closeHomeScreen(); $('lobbyModal').classList.remove('hidden'); });
    if ($('btnHomePractice')) $('btnHomePractice').addEventListener('click', () => startPracticeMode(prefs.arenaId));
    if ($('btnHomeChallenges')) $('btnHomeChallenges').addEventListener('click', () => { buildChallengePicker(); closeHomeScreen(); $('lobbyModal').classList.remove('hidden'); });
    if ($('btnHomeShop')) $('btnHomeShop').addEventListener('click', () => { renderShopModal('strikers'); $('shopModal').classList.remove('hidden'); });
    if ($('btnHomePlayers')) $('btnHomePlayers').addEventListener('click', openPlayersModal);
    if ($('btnHomeAdmin')) $('btnHomeAdmin').addEventListener('click', openAdminModal);
    if ($('btnHomeRanks')) $('btnHomeRanks').addEventListener('click', openLeaderboard);
    if ($('btnHomeShare')) $('btnHomeShare').addEventListener('click', () => openShareModal('apk'));

    if ($('btnOpenWorld')) $('btnOpenWorld').addEventListener('click', () => { renderWorldModal(); $('worldModal').classList.remove('hidden'); });
    if ($('btnCloseWorld')) $('btnCloseWorld').addEventListener('click', () => $('worldModal').classList.add('hidden'));
    if ($('btnOpenShop')) $('btnOpenShop').addEventListener('click', () => { renderShopModal(activeShopTab); $('shopModal').classList.remove('hidden'); });
    if ($('btnCloseShop')) $('btnCloseShop').addEventListener('click', () => $('shopModal').classList.add('hidden'));
    if ($('shopTabSeg')) {
      $('shopTabSeg').querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => renderShopModal(btn.dataset.tab));
      });
    }

    const bindHexSpawner = (id, kind) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('click', () => {
        if (mode !== 'practice') return;
        practiceTool = practiceTool === kind ? null : kind;
        updatePracticeCounts();
        updateHUD();
        if (practiceTool) showToast(`Tap 3D board to place ${kind} coin!`);
      });
    };
    bindHexSpawner('btnSpawnWhite', 'white');
    bindHexSpawner('btnSpawnBlack', 'black');
    bindHexSpawner('btnSpawnQueen', 'queen');
    if ($('btnSpawnRack')) {
      $('btnSpawnRack').addEventListener('click', () => {
        if (mode !== 'practice') return;
        practiceTool = null;
        match = new Engine.CarromMatch({ ruleMode: 'classic', arenaId: prefs.arenaId, x2Pocket: -1, startTurn: 0 });
        match.isPractice = true;
        updatePracticeCounts();
        updateHUD();
        showToast('Full 19-coin Centre Circle racked!');
      });
    }
    if ($('btnPracticeClear')) {
      $('btnPracticeClear').addEventListener('click', () => {
        if (mode !== 'practice') return;
        practiceTool = null;
        for (let i = 0; i < match.pieces.length; i++) {
          const p = match.pieces[i];
          if (p.kind !== 'striker') { p.state = 'pocketed'; p.vx = 0; p.vz = 0; }
        }
        updatePracticeCounts();
        updateHUD();
        showToast('Board cleared — tap Hex coins to place!');
      });
    }

    document.querySelectorAll('.emoji-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const em = btn.dataset.emoji;
        if (mode === 'online' || mode === 'spectator') wsSend({ type: 'EMOJI', emoji: em });
        else { showEmojiBubble(em, match.turn); addChatLine(players[match.turn] ? players[match.turn].name : 'You', em, false); }
      });
    });

    $('chatForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const input = $('chatInput'); const text = input.value.trim(); if (!text) return; input.value = '';
      if (mode === 'online' || mode === 'spectator') wsSend({ type: 'CHAT', text });
      else {
        const sender = (mode === 'local' && players[match.turn]) ? players[match.turn].name : (prefs.name || 'You');
        addChatLine(sender, text, false);
        showSpeech(text);
      }
    });

    ['lobbyModal', 'leaderboardModal', 'shareModal', 'adminModal', 'playersModal', 'worldModal', 'shopModal'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('click', (ev) => { if (ev.target === el) el.classList.add('hidden'); });
    });
  }

  bindUI();
  updateHUD();
  showSpeech('Good luck! 🤝');
  addChatLine('', 'Tap 🏠 Home for World Tour, Practise Mode & Skins Shop — or drag striker to shoot!', true);
  connectWS();
  requestAnimationFrame(loop);
})();
