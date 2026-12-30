/* =========================================================
   Carrom King Online — Shared Deterministic Physics & Rules
   Works identically in Node.js (CommonJS) and Browsers (UMD).
   Zero Math.random() calls inside simulation state/stepping.
   ========================================================= */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CarromEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FIXED_DT = 1 / 60;
  const SUBSTEPS = 4;
  const BOARD_HALF = 5.0;
  const POCKET_POS = 4.40;
  const POCKET_RADIUS = 0.54;
  const POCKET_CAPTURE_COIN = 0.52;
  const POCKET_CAPTURE_STRIKER = 0.50;
  const POCKETS = [
    { x: -POCKET_POS, z: -POCKET_POS }, // 0: top-left
    { x: POCKET_POS, z: -POCKET_POS },  // 1: top-right
    { x: POCKET_POS, z: POCKET_POS },   // 2: bottom-right
    { x: -POCKET_POS, z: POCKET_POS }   // 3: bottom-left
  ];

  const COIN_RADIUS = 0.34;
  const STRIKER_RADIUS = 0.47;
  const COIN_MASS = 1.0;
  const STRIKER_MASS = 2.6;

  const BASELINE_Z = 3.45;
  const BASELINE_X_LIMIT = 3.15;

  const MIN_STRIKE_SPEED = 4.5;
  const MAX_STRIKE_SPEED = 24.0;
  const WALL_RESTITUTION = 0.82;
  const PIECE_RESTITUTION = 0.90;
  const VISCOUS_DRAG = 0.55;
  const COULOMB_DECEL = 2.6;
  const STOP_SPEED = 0.03;
  const MAX_SIM_STEPS = 550;

  const FREESTYLE_TARGET = 120;

  const MATCH_FORMATS = [
    { id: 'single', label: 'Single Game', shortLabel: '1 Round', totalBoards: 1, durationSec: 0 },
    { id: '3game', label: '3 Rounds Game', shortLabel: '3 Rounds', totalBoards: 3, durationSec: 0 },
    { id: '5game', label: '5 Rounds Game', shortLabel: '5 Rounds', totalBoards: 5, durationSec: 0 },
    { id: '10min', label: '10 Min Game', shortLabel: '10 Min', totalBoards: 0, durationSec: 600 },
    { id: '15min', label: '15 Min Game', shortLabel: '15 Min', totalBoards: 0, durationSec: 900 }
  ];

  const MATCH_FORMAT_MAP = Object.create(null);
  for (const f of MATCH_FORMATS) MATCH_FORMAT_MAP[f.id] = f;

  function getMatchFormat(id) {
    return MATCH_FORMAT_MAP[id] || MATCH_FORMATS[0];
  }

  function normalizeShotTimes(input) {
    const parseOne = (val) => {
      const n = Number(val);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return Math.max(3, Math.min(60, Math.round(n)));
    };
    if (Array.isArray(input)) {
      return [parseOne(input[0]), parseOne(input[1])];
    }
    if (typeof input === 'number' || (typeof input === 'string' && input.trim() !== '')) {
      const t = parseOne(input);
      return [t, t];
    }
    return [0, 0];
  }

  const ARENAS = [
    {
      id: 'mumbai',
      name: 'Mumbai Club',
      subtitle: 'India · Rosewood & Teal',
      country: 'INDIA',
      landmark: 'india',
      entryFee: 1000,
      prizePool: 2000,
      worldTour: true,
      bumperColor: '#f27824',
      tableBgTop: '#0e4c45',
      tableBgBot: '#062420',
      bannerGrad: 'linear-gradient(90deg,#169c46,#54d432)',
      frameOuter: '#4a2614',
      frameMid: '#723d1e',
      frameInner: '#2e160a',
      deckLight: '#f3ddbc',
      deckDark: '#e2bd89',
      lineColor: '#3a2216',
      accentColor: '#c93a2b',
      starColor: '#c99335',
      brassColor: '#ebb954',
      pocketColor: '#0e0906',
      backdrop: '#0a332e'
    },
    {
      id: 'delhi',
      name: 'Delhi Royal',
      subtitle: 'Teak & Emerald',
      country: 'DELHI',
      landmark: 'india',
      entryFee: 2500,
      prizePool: 5000,
      worldTour: false,
      bumperColor: '#d9a441',
      tableBgTop: '#0f4739',
      tableBgBot: '#07221b',
      bannerGrad: 'linear-gradient(90deg,#1f7a53,#36b078)',
      frameOuter: '#2d1c12',
      frameMid: '#4c301c',
      frameInner: '#1e120a',
      deckLight: '#ece3cd',
      deckDark: '#d8c9a8',
      lineColor: '#1e3528',
      accentColor: '#1f6a46',
      starColor: '#c99738',
      brassColor: '#e0bc6f',
      pocketColor: '#0e1310',
      backdrop: '#131d17'
    },
    {
      id: 'jaipur',
      name: 'Jaipur Palace',
      subtitle: 'Sandstone & Brass',
      country: 'JAIPUR',
      landmark: 'india',
      entryFee: 5000,
      prizePool: 10000,
      worldTour: false,
      bumperColor: '#e86f34',
      tableBgTop: '#4a1d24',
      tableBgBot: '#1f0b0f',
      bannerGrad: 'linear-gradient(90deg,#b83a28,#e8872c)',
      frameOuter: '#4c2419',
      frameMid: '#6f3626',
      frameInner: '#31150e',
      deckLight: '#f5dec6',
      deckDark: '#e6c09d',
      lineColor: '#5c241b',
      accentColor: '#c4452b',
      starColor: '#d19232',
      brassColor: '#eab962',
      pocketColor: '#1c0b08',
      backdrop: '#231410'
    },
    {
      id: 'dubai',
      name: 'Dubai Lounge',
      subtitle: 'Dubai · Walnut & Gold',
      country: 'DUBAI',
      landmark: 'dubai',
      entryFee: 5000,
      prizePool: 10000,
      worldTour: true,
      bumperColor: '#e8b339',
      tableBgTop: '#2f194b',
      tableBgBot: '#140826',
      bannerGrad: 'linear-gradient(90deg,#5d32c9,#a44bff)',
      frameOuter: '#221813',
      frameMid: '#433024',
      frameInner: '#140e0a',
      deckLight: '#eedcb8',
      deckDark: '#d6b889',
      lineColor: '#2c211a',
      accentColor: '#b07e28',
      starColor: '#e0ad3e',
      brassColor: '#f5cf70',
      pocketColor: '#0e0b09',
      backdrop: '#1f1034'
    },
    {
      id: 'london',
      name: 'London Parlour',
      subtitle: 'London · Mahogany & Crimson',
      country: 'LONDON',
      landmark: 'london',
      entryFee: 10000,
      prizePool: 20000,
      worldTour: true,
      bumperColor: '#e53935',
      tableBgTop: '#163252',
      tableBgBot: '#091626',
      bannerGrad: 'linear-gradient(90deg,#1a68c7,#c72638)',
      frameOuter: '#351c1a',
      frameMid: '#59302c',
      frameInner: '#21100f',
      deckLight: '#ebe2d4',
      deckDark: '#d6c7b2',
      lineColor: '#23313b',
      accentColor: '#9e262b',
      starColor: '#c99b3c',
      brassColor: '#e4c06d',
      pocketColor: '#0f1214',
      backdrop: '#102138'
    },
    {
      id: 'egypt',
      name: 'Cairo Sands',
      subtitle: 'Egypt · Amber & Pharaoh Gold',
      country: 'EGYPT',
      landmark: 'egypt',
      entryFee: 15000,
      prizePool: 30000,
      worldTour: true,
      bumperColor: '#f0b12e',
      tableBgTop: '#473014',
      tableBgBot: '#1d1206',
      bannerGrad: 'linear-gradient(90deg,#a66c1a,#e8be43)',
      frameOuter: '#3d2610',
      frameMid: '#63401c',
      frameInner: '#241508',
      deckLight: '#f6e3be',
      deckDark: '#e3c38c',
      lineColor: '#4c3214',
      accentColor: '#c47b1d',
      starColor: '#d99e28',
      brassColor: '#f4ca5c',
      pocketColor: '#140c04',
      backdrop: '#2e1e0b'
    },
    {
      id: 'singapore',
      name: 'Singapore Marina',
      subtitle: 'Singapore · Honey Wood & Cyan',
      country: 'SINGAPORE',
      landmark: 'singapore',
      entryFee: 20000,
      prizePool: 40000,
      worldTour: true,
      bumperColor: '#f27824',
      tableBgTop: '#0d4f49',
      tableBgBot: '#052220',
      bannerGrad: 'linear-gradient(90deg,#088296,#26d1c6)',
      frameOuter: '#542c16',
      frameMid: '#8a4c24',
      frameInner: '#361a0b',
      deckLight: '#f2d9b4',
      deckDark: '#dfa972',
      lineColor: '#235e46',
      accentColor: '#187d5b',
      starColor: '#d49a2a',
      brassColor: '#f0bf52',
      pocketColor: '#0c0806',
      backdrop: '#093430'
    },
    {
      id: 'france',
      name: 'Paris Royale',
      subtitle: 'France · Sapphire & Ivory',
      country: 'FRANCE',
      landmark: 'france',
      entryFee: 35000,
      prizePool: 70000,
      worldTour: true,
      bumperColor: '#26a6c9',
      tableBgTop: '#16354d',
      tableBgBot: '#091826',
      bannerGrad: 'linear-gradient(90deg,#128599,#38c6a8)',
      frameOuter: '#2d2028',
      frameMid: '#4c3644',
      frameInner: '#1b1118',
      deckLight: '#f3ece4',
      deckDark: '#ddd0c2',
      lineColor: '#27354a',
      accentColor: '#2d7fb8',
      starColor: '#d1a345',
      brassColor: '#e8c46e',
      pocketColor: '#0c0d14',
      backdrop: '#102436'
    },
    {
      id: 'usa',
      name: 'New York Grand',
      subtitle: 'USA · Obsidian & Neon Red',
      country: 'USA',
      landmark: 'usa',
      entryFee: 50000,
      prizePool: 100000,
      worldTour: true,
      bumperColor: '#ff5252',
      tableBgTop: '#3e1824',
      tableBgBot: '#18080e',
      bannerGrad: 'linear-gradient(90deg,#b82222,#2453b8)',
      frameOuter: '#1c1921',
      frameMid: '#373042',
      frameInner: '#100d14',
      deckLight: '#efe3d4',
      deckDark: '#d6c1a7',
      lineColor: '#1e2736',
      accentColor: '#c92c34',
      starColor: '#dfa93a',
      brassColor: '#f4ca62',
      pocketColor: '#09090d',
      backdrop: '#260d16'
    }
  ];

  const WORLD_TOUR_IDS = ['mumbai', 'dubai', 'london', 'egypt', 'singapore', 'france', 'usa'];

  const ARENA_MAP = Object.create(null);
  for (const a of ARENAS) ARENA_MAP[a.id] = a;

  const STRIKER_SKINS = [
    {
      id: 'filigree',
      name: 'Brass Filigree',
      body: '#f6efe0',
      rim: '#c79739',
      ring: '#9e6b21',
      glyph: '#b83227',
      shine: '#fffaf0'
    },
    {
      id: 'violet',
      name: 'Royal Mandala',
      body: '#f7f1ff',
      rim: '#5b2d99',
      ring: '#d8a93f',
      glyph: '#3d1c6e',
      shine: '#ffffff'
    },
    {
      id: 'emerald',
      name: 'Royal Emerald',
      body: '#e5f2ea',
      rim: '#1d714a',
      ring: '#124a30',
      glyph: '#d4a33b',
      shine: '#f6fff9'
    },
    {
      id: 'crimson',
      name: 'Jaipur Crimson',
      body: '#fae8e4',
      rim: '#a62b23',
      ring: '#6d1914',
      glyph: '#e0b04e',
      shine: '#fff5f3'
    },
    {
      id: 'obsidian',
      name: 'Obsidian Gold',
      body: '#2a2623',
      rim: '#d6ac53',
      ring: '#8f6922',
      glyph: '#f2d388',
      shine: '#544a42'
    },
    {
      id: 'ivory',
      name: 'Pearl Ivory',
      body: '#fcf8ef',
      rim: '#7b6851',
      ring: '#4a3d2f',
      glyph: '#2e5947',
      shine: '#ffffff'
    }
  ];

  const STRIKER_SKIN_MAP = Object.create(null);
  for (const s of STRIKER_SKINS) STRIKER_SKIN_MAP[s.id] = s;

  const PUCK_SKINS = [
    {
      id: 'classic',
      name: 'Classic Wood',
      swatchWhite: '#f0ddc2',
      swatchBlack: '#2b241f',
      swatchQueen: '#c8261e',
      whiteSide: ['#9a7e57', '#e3ceb0', '#fff9ee', '#c8ac82', '#7a603e'],
      whiteTop: ['#fffdf7', '#eddac0', '#c5a474'],
      whiteRing: 'rgba(155, 118, 68, 0.45)',
      blackSide: ['#0a0807', '#4c433e', '#191412', '#594e46', '#090706'],
      blackTop: ['#5a5049', '#26201c', '#120e0b'],
      blackRing: 'rgba(218, 194, 152, 0.28)',
      queenSide: ['#4c0b09', '#c92e25', '#f05f52', '#991b14', '#3d0806'],
      queenTop: ['#ff6d5d', '#b8241d', '#6f110d'],
      queenRing: 'rgba(255, 214, 130, 0.72)'
    },
    {
      id: 'ocean',
      name: 'Ocean Blue',
      swatchWhite: '#f7ece2',
      swatchBlack: '#1e88e5',
      swatchQueen: '#e91e63',
      whiteSide: ['#9f8062', '#e8d0ba', '#fff9f2', '#caa989', '#7d5f43'],
      whiteTop: ['#fffdfb', '#f0dac6', '#cba37d'],
      whiteRing: 'rgba(160, 115, 76, 0.45)',
      blackSide: ['#06244f', '#1e88e5', '#6bc1ff', '#1565c0', '#051d3d'],
      blackTop: ['#64b5f6', '#1976d2', '#0d47a1'],
      blackRing: 'rgba(215, 240, 255, 0.65)',
      queenSide: ['#6b0b34', '#e91e63', '#ff7fb0', '#b8124d', '#540828'],
      queenTop: ['#ff75a8', '#e91e63', '#8c0f3c'],
      queenRing: 'rgba(255, 224, 160, 0.8)'
    },
    {
      id: 'emerald',
      name: 'Emerald Glow',
      swatchWhite: '#f4eee3',
      swatchBlack: '#26b84e',
      swatchQueen: '#e91e83',
      whiteSide: ['#9a8872', '#e5dac8', '#fffdf8', '#c6b397', '#7b6851'],
      whiteTop: ['#ffffff', '#ece3d3', '#c8b391'],
      whiteRing: 'rgba(150, 120, 82, 0.42)',
      blackSide: ['#063814', '#26b84e', '#7af295', '#158f36', '#04260e'],
      blackTop: ['#72e88c', '#20ab46', '#0d6e29'],
      blackRing: 'rgba(215, 255, 224, 0.65)',
      queenSide: ['#630936', '#e91e83', '#ff80be', '#ad105e', '#470626'],
      queenTop: ['#ff70b8', '#d81b76', '#7a0c42'],
      queenRing: 'rgba(255, 226, 150, 0.8)'
    },
    {
      id: 'ruby',
      name: 'Royal Ruby',
      swatchWhite: '#ffeed1',
      swatchBlack: '#302926',
      swatchQueen: '#d32f2f',
      whiteSide: ['#9e7c3e', '#ebd199', '#fff7e0', '#cfa85c', '#7c5d26'],
      whiteTop: ['#fffaf0', '#f4dc9d', '#c99b44'],
      whiteRing: 'rgba(145, 102, 26, 0.48)',
      blackSide: ['#110d0b', '#524339', '#241c18', '#5e4b3d', '#0b0807'],
      blackTop: ['#665448', '#2c231e', '#140f0c'],
      blackRing: 'rgba(245, 204, 108, 0.55)',
      queenSide: ['#590808', '#d32f2f', '#ff7961', '#9a0007', '#3f0505'],
      queenTop: ['#ff6e61', '#c62828', '#750d0d'],
      queenRing: 'rgba(255, 220, 125, 0.82)'
    }
  ];

  const PUCK_SKIN_MAP = Object.create(null);
  for (const ps of PUCK_SKINS) PUCK_SKIN_MAP[ps.id] = ps;

  const AVATARS = ['👑', '🐯', '🦅', '🪷', '💎', '⚔️', '⭐', '🏆'];

  function round3(n) {
    return Math.round(n * 1000) / 1000;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function getArena(id) {
    return ARENA_MAP[id] || ARENAS[0];
  }

  function getStrikerSkin(id) {
    return STRIKER_SKIN_MAP[id] || STRIKER_SKINS[0];
  }

  function getPuckSkin(id) {
    return PUCK_SKIN_MAP[id] || PUCK_SKINS[0];
  }

  function buildRackPieces(ruleMode) {
    const pieces = [];
    let nextId = 0;
    const isDisc = ruleMode === 'disc';

    const pushPiece = (kind, x, z) => {
      const r = kind === 'striker' ? STRIKER_RADIUS : COIN_RADIUS;
      const mass = kind === 'striker' ? STRIKER_MASS : COIN_MASS;
      pieces.push({
        id: nextId++,
        kind,
        state: 'active',
        x,
        z,
        vx: 0,
        vz: 0,
        r,
        mass
      });
    };

    // Queen at center for Classic & Freestyle (omitted in Disc Pool -> 19 pieces total)
    let queen = null;
    if (!isDisc) {
      pushPiece('queen', 0, 0);
      queen = pieces[pieces.length - 1];
    }

    // Inner ring: 6 alternating coins at radius 0.70 (zero overlap with center queen & neighbors)
    const rInner = 0.70;
    for (let i = 0; i < 6; i++) {
      const ang = (i * 60 - 90) * Math.PI / 180;
      const kind = i % 2 === 0 ? 'white' : 'black';
      pushPiece(kind, Math.cos(ang) * rInner, Math.sin(ang) * rInner);
    }

    // Outer ring: 6 corner coins (white) at r = 1.40 + 6 edge-mid coins (black) at r = 1.2124356
    // Hex-packed geometry guarantees >= 0.70 center spacing for all pairs (coin diameter = 0.68)
    const rCorner = 1.40;
    const rMid = 1.2124356;
    for (let i = 0; i < 6; i++) {
      const angC = (i * 60 - 90) * Math.PI / 180;
      pushPiece('white', Math.cos(angC) * rCorner, Math.sin(angC) * rCorner);
    }
    for (let i = 0; i < 6; i++) {
      const angM = (i * 60 - 60) * Math.PI / 180;
      pushPiece('black', Math.cos(angM) * rMid, Math.sin(angM) * rMid);
    }

    // Striker on Seat 0 baseline
    pushPiece('striker', 0, BASELINE_Z);
    const striker = pieces[pieces.length - 1];

    return { pieces, queen, striker };
  }

  class CarromMatch {
    constructor(opts) {
      const o = opts || {};
      this.ruleMode = (o.ruleMode === 'freestyle' || o.ruleMode === 'disc') ? o.ruleMode : 'classic';
      this.arenaId = ARENA_MAP[o.arenaId] ? o.arenaId : 'mumbai';
      this.x2Pocket = typeof o.x2Pocket === 'number' ? o.x2Pocket : 0;
      this.phase = 'aim';
      this.turn = o.startTurn === 1 ? 1 : 0;
      this.winner = null;
      this.shotCount = 0;
      this.points = [0, 0];
      this.coinsPotted = [0, 0];
      this.streaks = [0, 0];
      this.queenState = this.ruleMode === 'disc' ? 'none' : 'board';
      this.queenOwner = null;
      this.simSteps = 0;

      const rack = buildRackPieces(this.ruleMode);
      this.pieces = rack.pieces;
      this.queen = rack.queen;
      this.striker = rack.striker;
      this.striker.z = this.turn === 0 ? BASELINE_Z : -BASELINE_Z;
      this.turnEvents = this._emptyTurnEvents();
    }

    _emptyTurnEvents() {
      return {
        white: 0,
        black: 0,
        queen: false,
        queenX2: false,
        foul: false,
        pocketedAny: 0
      };
    }

    isStrikerClear(x, z) {
      const sr = this.striker.r;
      for (let i = 0; i < this.pieces.length; i++) {
        const p = this.pieces[i];
        if (p === this.striker || p.state !== 'active') continue;
        const dist = Math.hypot(x - p.x, z - p.z);
        if (dist < sr + p.r - 0.005) return false;
      }
      return true;
    }

    findClearBaselineX(seat, preferredX) {
      const pref = clamp(Number.isFinite(preferredX) ? preferredX : 0, -BASELINE_X_LIMIT, BASELINE_X_LIMIT);
      const z = seat === 0 ? BASELINE_Z : -BASELINE_Z;
      if (this.isStrikerClear(pref, z)) return round3(pref);
      for (let step = 1; step <= 80; step++) {
        const off = step * 0.08;
        const right = pref + off;
        if (right <= BASELINE_X_LIMIT && this.isStrikerClear(right, z)) return round3(right);
        const left = pref - off;
        if (left >= -BASELINE_X_LIMIT && this.isStrikerClear(left, z)) return round3(left);
      }
      return round3(pref);
    }

    setStrikerX(seat, x) {
      if (this.phase !== 'aim' || seat !== this.turn) {
        return { ok: false, error: 'Cannot slide striker right now' };
      }
      if (!Number.isFinite(x)) {
        return { ok: false, error: 'Invalid striker position' };
      }
      const clamped = clamp(x, -BASELINE_X_LIMIT, BASELINE_X_LIMIT);
      this.striker.x = clamped;
      this.striker.z = seat === 0 ? BASELINE_Z : -BASELINE_Z;
      this.striker.state = 'active';
      this.striker.vx = 0;
      this.striker.vz = 0;
      return { ok: true, x: clamped };
    }

    strike(seat, dx, dz, power, sx, boost) {
      if (this.phase !== 'aim') {
        return { ok: false, error: 'Shot already in progress or match ended' };
      }
      if (seat !== this.turn) {
        return { ok: false, error: 'Not your turn' };
      }
      if (!Number.isFinite(dx) || !Number.isFinite(dz) || !Number.isFinite(power)) {
        return { ok: false, error: 'Invalid shot parameters' };
      }
      const len = Math.hypot(dx, dz);
      if (len < 1e-6 || power <= 0) {
        return { ok: false, error: 'Invalid shot vector' };
      }

      if (typeof sx === 'number' && Number.isFinite(sx)) {
        const clamped = clamp(sx, -BASELINE_X_LIMIT, BASELINE_X_LIMIT);
        this.striker.x = clamped;
        this.striker.z = seat === 0 ? BASELINE_Z : -BASELINE_Z;
      } else {
        this.striker.z = seat === 0 ? BASELINE_Z : -BASELINE_Z;
      }

      const nx = dx / len;
      const nz = dz / len;
      const p = clamp(power, 0.05, 1.0);
      const baseSpeed = MIN_STRIKE_SPEED + p * (MAX_STRIKE_SPEED - MIN_STRIKE_SPEED);
      const speed = baseSpeed * (boost ? 1.22 : 1.0);

      this.striker.state = 'active';
      this.striker.vx = nx * speed;
      this.striker.vz = nz * speed;
      this.turnEvents = this._emptyTurnEvents();
      this.phase = 'simulating';
      this.simSteps = 0;
      this.shotCount += 1;

      return { ok: true, shotCount: this.shotCount, speed, boost: !!boost };
    }

    step(dt) {
      const stepDt = (typeof dt === 'number' && dt > 0) ? dt : FIXED_DT;
      if (this.phase !== 'simulating') {
        return { settled: true, hits: [], pockets: [] };
      }

      this.simSteps += 1;
      const subDt = stepDt / SUBSTEPS;
      const hits = [];
      const pockets = [];
      const n = this.pieces.length;

      for (let sub = 0; sub < SUBSTEPS; sub++) {
        // 1) Integrate positions
        for (let i = 0; i < n; i++) {
          const p = this.pieces[i];
          if (p.state !== 'active') continue;
          p.x += p.vx * subDt;
          p.z += p.vz * subDt;
        }

        // 2) Pocket capture checks
        for (let i = 0; i < n; i++) {
          const p = this.pieces[i];
          if (p.state !== 'active') continue;
          const capR = p.kind === 'striker' ? POCKET_CAPTURE_STRIKER : POCKET_CAPTURE_COIN;
          for (let pi = 0; pi < 4; pi++) {
            const pk = POCKETS[pi];
            const dist = Math.hypot(p.x - pk.x, p.z - pk.z);
            if (dist < capR) {
              p.state = 'pocketed';
              p.vx = 0;
              p.vz = 0;
              const isX2 = pi === this.x2Pocket;
              const mult = isX2 ? 2 : 1;
              if (p.kind === 'striker') {
                this.turnEvents.foul = true;
              } else {
                this.turnEvents.pocketedAny += 1;
                if (p.kind === 'queen') {
                  this.turnEvents.queen = true;
                  this.turnEvents.queenX2 = isX2;
                } else if (p.kind === 'white') {
                  this.turnEvents.white += 1;
                  if (this.ruleMode === 'freestyle') {
                    this.points[this.turn] += 20 * mult;
                    this.coinsPotted[this.turn] += 1;
                  } else {
                    this.points[0] += 20 * mult;
                  }
                } else if (p.kind === 'black') {
                  this.turnEvents.black += 1;
                  if (this.ruleMode === 'freestyle') {
                    this.points[this.turn] += 10 * mult;
                    this.coinsPotted[this.turn] += 1;
                  } else {
                    this.points[1] += 20 * mult;
                  }
                }
              }
              pockets.push({
                id: p.id,
                kind: p.kind,
                pocket: pi,
                x2: isX2,
                x: pk.x,
                z: pk.z
              });
              break;
            }
          }
        }

        // 3) Frame cushion rebounds
        for (let i = 0; i < n; i++) {
          const p = this.pieces[i];
          if (p.state !== 'active') continue;
          const lim = BOARD_HALF - p.r;
          if (p.x < -lim) {
            p.x = -lim;
            if (p.vx < 0) {
              const imp = Math.abs(p.vx);
              p.vx = -p.vx * WALL_RESTITUTION;
              if (imp > 0.35 && hits.length < 18) {
                hits.push({ type: 'wall', impulse: round3(imp), x: round3(p.x), z: round3(p.z) });
              }
            }
          } else if (p.x > lim) {
            p.x = lim;
            if (p.vx > 0) {
              const imp = Math.abs(p.vx);
              p.vx = -p.vx * WALL_RESTITUTION;
              if (imp > 0.35 && hits.length < 18) {
                hits.push({ type: 'wall', impulse: round3(imp), x: round3(p.x), z: round3(p.z) });
              }
            }
          }
          if (p.z < -lim) {
            p.z = -lim;
            if (p.vz < 0) {
              const imp = Math.abs(p.vz);
              p.vz = -p.vz * WALL_RESTITUTION;
              if (imp > 0.35 && hits.length < 18) {
                hits.push({ type: 'wall', impulse: round3(imp), x: round3(p.x), z: round3(p.z) });
              }
            }
          } else if (p.z > lim) {
            p.z = lim;
            if (p.vz > 0) {
              const imp = Math.abs(p.vz);
              p.vz = -p.vz * WALL_RESTITUTION;
              if (imp > 0.35 && hits.length < 18) {
                hits.push({ type: 'wall', impulse: round3(imp), x: round3(p.x), z: round3(p.z) });
              }
            }
          }
        }

        // 4) Pairwise elastic disc collisions (deterministic i < j ordering)
        for (let i = 0; i < n; i++) {
          const a = this.pieces[i];
          if (a.state !== 'active') continue;
          for (let j = i + 1; j < n; j++) {
            const b = this.pieces[j];
            if (b.state !== 'active') continue;
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const minDist = a.r + b.r;
            const d2 = dx * dx + dz * dz;
            if (d2 >= minDist * minDist) continue;

            const dist = Math.sqrt(d2);
            let nx = 1;
            let nz = 0;
            if (dist > 1e-8) {
              nx = dx / dist;
              nz = dz / dist;
            }

            const invMa = 1 / a.mass;
            const invMb = 1 / b.mass;
            const invSum = invMa + invMb;

            // Positional separation
            const overlap = minDist - dist;
            if (overlap > 0) {
              const corr = overlap / invSum;
              a.x -= nx * corr * invMa;
              a.z -= nz * corr * invMa;
              b.x += nx * corr * invMb;
              b.z += nz * corr * invMb;
            }

            // Relative velocity along normal
            const rvx = b.vx - a.vx;
            const rvz = b.vz - a.vz;
            const velAlongNormal = rvx * nx + rvz * nz;
            if (velAlongNormal < 0) {
              const jImp = -(1 + PIECE_RESTITUTION) * velAlongNormal / invSum;
              const ix = jImp * nx;
              const iz = jImp * nz;
              a.vx -= ix * invMa;
              a.vz -= iz * invMa;
              b.vx += ix * invMb;
              b.vz += iz * invMb;
              if (jImp > 0.35 && hits.length < 22) {
                hits.push({
                  type: 'piece',
                  impulse: round3(jImp),
                  x: round3((a.x + b.x) * 0.5),
                  z: round3((a.z + b.z) * 0.5)
                });
              }
            }
          }
        }

        // 5) Powder friction (viscous + Coulomb dry decel)
        const drag = Math.max(0, 1 - VISCOUS_DRAG * subDt);
        for (let i = 0; i < n; i++) {
          const p = this.pieces[i];
          if (p.state !== 'active') continue;
          p.vx *= drag;
          p.vz *= drag;
          const spd = Math.hypot(p.vx, p.vz);
          if (spd <= STOP_SPEED) {
            p.vx = 0;
            p.vz = 0;
          } else {
            const newSpd = spd - COULOMB_DECEL * subDt;
            if (newSpd <= STOP_SPEED) {
              p.vx = 0;
              p.vz = 0;
            } else {
              const scale = newSpd / spd;
              p.vx *= scale;
              p.vz *= scale;
            }
          }
        }
      }

      // Check settle
      let anyMoving = false;
      for (let i = 0; i < n; i++) {
        const p = this.pieces[i];
        if (p.state === 'active' && (p.vx !== 0 || p.vz !== 0)) {
          anyMoving = true;
          break;
        }
      }

      if (!anyMoving || this.simSteps >= MAX_SIM_STEPS) {
        if (anyMoving) {
          for (let i = 0; i < n; i++) {
            this.pieces[i].vx = 0;
            this.pieces[i].vz = 0;
          }
        }
        const summary = this.resolveTurn();
        return { settled: true, summary, hits, pockets };
      }

      return { settled: false, hits, pockets };
    }

    respawnAtCenter(piece) {
      piece.state = 'active';
      piece.vx = 0;
      piece.vz = 0;

      const isClear = (cx, cz) => {
        const lim = BOARD_HALF - piece.r - 0.1;
        if (cx < -lim || cx > lim || cz < -lim || cz > lim) return false;
        for (let i = 0; i < this.pieces.length; i++) {
          const o = this.pieces[i];
          if (o === piece || o.state !== 'active') continue;
          if (Math.hypot(cx - o.x, cz - o.z) < piece.r + o.r + 0.02) return false;
        }
        return true;
      };

      if (isClear(0, 0)) {
        piece.x = 0;
        piece.z = 0;
        return;
      }
      for (let ring = 1; ring <= 8; ring++) {
        const r = ring * 0.72;
        const count = 16;
        for (let k = 0; k < count; k++) {
          const ang = (k / count) * Math.PI * 2;
          const cx = Math.cos(ang) * r;
          const cz = Math.sin(ang) * r;
          if (isClear(cx, cz)) {
            piece.x = round3(cx);
            piece.z = round3(cz);
            return;
          }
        }
      }
      piece.x = 0;
      piece.z = 0;
    }

    resolveTurn() {
      if (this.isPractice) {
        this.turn = 0;
        this.phase = 'aim';
        this.striker.state = 'active';
        this.striker.vx = 0;
        this.striker.vz = 0;
        this.striker.z = BASELINE_Z;
        this.striker.x = this.findClearBaselineX(0, 0);
        const eventsCopy = {
          white: this.turnEvents.white,
          black: this.turnEvents.black,
          queen: this.turnEvents.queen,
          queenX2: this.turnEvents.queenX2,
          foul: this.turnEvents.foul,
          pocketedAny: this.turnEvents.pocketedAny
        };
        this.turnEvents = this._emptyTurnEvents();
        return {
          shooter: 0,
          keepTurn: true,
          nextTurn: 0,
          outcome: eventsCopy.foul ? 'practice_foul' : (eventsCopy.pocketedAny > 0 ? 'scored' : 'practice'),
          streak: 0,
          events: eventsCopy,
          winner: null,
          phase: 'aim'
        };
      }

      const shooter = this.turn;
      const ev = this.turnEvents;
      const ownKind = shooter === 0 ? 'white' : 'black';
      const ownPotted = this.ruleMode === 'freestyle'
        ? Math.max(ev.white + ev.black, ev.pocketedAny - (ev.queen ? 1 : 0))
        : (shooter === 0 ? ev.white : ev.black);

      let keepTurn = false;
      let outcome = 'miss';

      if (ev.foul) {
        this.points[shooter] = Math.max(0, this.points[shooter] - 20);
        if (this.ruleMode === 'freestyle') {
          const retCoin = this.pieces.find(p => p.kind === 'black' && p.state === 'pocketed')
            || this.pieces.find(p => p.kind === 'white' && p.state === 'pocketed');
          if (retCoin) this.respawnAtCenter(retCoin);
          this.coinsPotted[shooter] = Math.max(0, this.coinsPotted[shooter] - 1);
        } else {
          const retCoin = this.pieces.find(p => p.kind === ownKind && p.state === 'pocketed');
          if (retCoin) this.respawnAtCenter(retCoin);
        }
        if (this.queen && (ev.queen || (this.queenState === 'pending_cover' && this.queenOwner === shooter))) {
          this.queenState = 'board';
          this.queenOwner = null;
          this.respawnAtCenter(this.queen);
        }
        keepTurn = false;
        outcome = 'foul';
      } else if (this.queen) {
        if (ev.queen && ownPotted > 0) {
          this.queenState = 'covered';
          this.queenOwner = shooter;
          this.points[shooter] += ev.queenX2 ? 100 : 50;
          keepTurn = true;
          outcome = 'queen_covered';
        } else if (ev.queen) {
          this.queenState = 'pending_cover';
          this.queenOwner = shooter;
          keepTurn = true;
          outcome = 'queen_pending';
        } else if (this.queenState === 'pending_cover' && this.queenOwner === shooter) {
          if (ownPotted > 0) {
            this.queenState = 'covered';
            this.points[shooter] += 50;
            keepTurn = true;
            outcome = 'queen_covered';
          } else {
            this.queenState = 'board';
            this.queenOwner = null;
            this.respawnAtCenter(this.queen);
            keepTurn = false;
            outcome = 'queen_returned';
          }
        } else {
          keepTurn = ownPotted > 0;
          outcome = keepTurn ? 'scored' : 'miss';
        }
      } else {
        // Disc Pool mode (no Queen)
        keepTurn = ownPotted > 0;
        outcome = keepTurn ? 'scored' : 'miss';
      }

      // Sync pocketed coin tallies accurately in Classic & Disc modes
      if (this.ruleMode !== 'freestyle') {
        let pW = 0;
        let pB = 0;
        for (let i = 0; i < this.pieces.length; i++) {
          const p = this.pieces[i];
          if (p.state === 'pocketed') {
            if (p.kind === 'white') pW++;
            else if (p.kind === 'black') pB++;
          }
        }
        this.coinsPotted[0] = pW;
        this.coinsPotted[1] = pB;
      }

      // Win conditions
      let remW = 0;
      let remB = 0;
      for (let i = 0; i < this.pieces.length; i++) {
        const p = this.pieces[i];
        if (p.state === 'active') {
          if (p.kind === 'white') remW++;
          else if (p.kind === 'black') remB++;
        }
      }

      if (this.challenge) {
        const remQ = (this.queen && this.queen.state === 'active') ? 1 : 0;
        const targetsCleared = remW === 0 && remQ === 0;
        if (targetsCleared) {
          this.phase = 'gameover';
          this.winner = 0;
          this.challengeStars = this.shotCount <= this.challenge.par
            ? 3
            : (this.shotCount <= this.challenge.par + 1 ? 2 : 1);
          outcome = 'challenge_won';
        } else if (this.shotCount >= this.challenge.maxShots) {
          this.phase = 'gameover';
          this.winner = 1;
          this.challengeStars = 0;
          outcome = 'challenge_failed';
        } else {
          keepTurn = true;
        }
      } else if (this.ruleMode === 'freestyle') {
        if (this.points[0] >= FREESTYLE_TARGET || this.points[1] >= FREESTYLE_TARGET) {
          this.phase = 'gameover';
          this.winner = this.points[0] >= this.points[1] ? 0 : 1;
        } else if (remW === 0 && remB === 0) {
          this.phase = 'gameover';
          this.winner = this.points[0] >= this.points[1] ? 0 : 1;
        }
      } else {
        if (remW === 0 && remB > 0) {
          this.phase = 'gameover';
          this.winner = 0;
        } else if (remB === 0 && remW > 0) {
          this.phase = 'gameover';
          this.winner = 1;
        } else if (remW === 0 && remB === 0) {
          this.phase = 'gameover';
          this.winner = this.points[0] >= this.points[1] ? 0 : 1;
        }
      }

      const nextTurn = this.challenge ? 0 : (keepTurn ? shooter : (1 - shooter));
      if (this.phase !== 'gameover') {
        this.turn = nextTurn;
        this.phase = 'aim';
        this.striker.state = 'active';
        this.striker.vx = 0;
        this.striker.vz = 0;
        this.striker.z = nextTurn === 0 ? BASELINE_Z : -BASELINE_Z;
        this.striker.x = this.findClearBaselineX(nextTurn, 0);
      }

      if (ev.foul) {
        this.streaks[shooter] = 0;
      } else if (ownPotted > 0 || ev.queen) {
        this.streaks[shooter] = (this.streaks[shooter] || 0) + 1;
      } else {
        this.streaks[shooter] = 0;
      }
      const eventsCopy = {
        white: ev.white,
        black: ev.black,
        queen: ev.queen,
        queenX2: ev.queenX2,
        foul: ev.foul,
        pocketedAny: ev.pocketedAny
      };
      this.turnEvents = this._emptyTurnEvents();

      return {
        shooter,
        keepTurn,
        nextTurn,
        outcome,
        streak: this.streaks[shooter],
        events: eventsCopy,
        winner: this.winner,
        phase: this.phase
      };
    }

    skipTurnTimeout() {
      if (this.phase !== 'aim') return { ok: false };
      const timedOutSeat = this.turn;
      this.streaks[timedOutSeat] = 0;
      if (this.queen && this.queenState === 'pending_cover' && this.queenOwner === timedOutSeat) {
        this.queenState = 'board';
        this.queenOwner = null;
        this.respawnAtCenter(this.queen);
      }
      this.turn = 1 - timedOutSeat;
      this.striker.state = 'active';
      this.striker.vx = 0;
      this.striker.vz = 0;
      this.striker.z = this.turn === 0 ? BASELINE_Z : -BASELINE_Z;
      this.striker.x = this.findClearBaselineX(this.turn, 0);
      this.turnEvents = this._emptyTurnEvents();
      return { ok: true, timedOutSeat, nextTurn: this.turn };
    }

    getCompactFrame() {
      return this.pieces.map((p) => [round3(p.x), round3(p.z), p.state === 'active' ? 1 : 0]);
    }

    getFullSnapshot() {
      return {
        ruleMode: this.ruleMode,
        arenaId: this.arenaId,
        x2Pocket: this.x2Pocket,
        phase: this.phase,
        turn: this.turn,
        winner: this.winner,
        shotCount: this.shotCount,
        points: [this.points[0], this.points[1]],
        coinsPotted: [this.coinsPotted[0], this.coinsPotted[1]],
        streaks: [this.streaks[0] || 0, this.streaks[1] || 0],
        queenState: this.queenState,
        queenOwner: this.queenOwner,
        pieces: this.pieces.map((p) => ({
          id: p.id,
          kind: p.kind,
          state: p.state,
          x: p.x,
          z: p.z,
          vx: p.vx,
          vz: p.vz,
          r: p.r
        }))
      };
    }

    loadSnapshot(snap) {
      if (!snap) return;
      this.ruleMode = snap.ruleMode;
      this.arenaId = snap.arenaId;
      this.x2Pocket = snap.x2Pocket;
      this.phase = snap.phase;
      this.turn = snap.turn;
      this.winner = snap.winner;
      this.shotCount = snap.shotCount;
      this.points = [snap.points[0], snap.points[1]];
      this.coinsPotted = [snap.coinsPotted[0], snap.coinsPotted[1]];
      this.streaks = Array.isArray(snap.streaks) ? [snap.streaks[0] || 0, snap.streaks[1] || 0] : [0, 0];
      this.queenState = snap.queenState;
      this.queenOwner = snap.queenOwner;

      if (snap.pieces.length !== this.pieces.length) {
        this.pieces = snap.pieces.map((p) => ({
          id: p.id,
          kind: p.kind,
          state: p.state,
          x: p.x,
          z: p.z,
          vx: p.vx || 0,
          vz: p.vz || 0,
          r: p.r || (p.kind === 'striker' ? STRIKER_RADIUS : COIN_RADIUS),
          mass: p.kind === 'striker' ? STRIKER_MASS : COIN_MASS
        }));
      } else {
        for (let i = 0; i < snap.pieces.length; i++) {
          const sp = snap.pieces[i];
          const dp = this.pieces[i];
          dp.id = sp.id;
          dp.kind = sp.kind;
          dp.state = sp.state;
          dp.x = sp.x;
          dp.z = sp.z;
          dp.vx = sp.vx || 0;
          dp.vz = sp.vz || 0;
          dp.r = sp.r || dp.r;
        }
      }
      this.queen = this.pieces.find((p) => p.kind === 'queen') || null;
      this.striker = this.pieces.find((p) => p.kind === 'striker') || null;
    }
  }

  function raycastFirst(match, ox, oz, nx, nz, sr) {
    let bestT = 1e9;
    let hitPiece = null;

    for (let i = 0; i < match.pieces.length; i++) {
      const p = match.pieces[i];
      if (p === match.striker || p.state !== 'active') continue;
      const R = sr + p.r;
      const ocx = ox - p.x;
      const ocz = oz - p.z;
      const b = ocx * nx + ocz * nz;
      const c = ocx * ocx + ocz * ocz - R * R;
      const disc = b * b - c;
      if (disc < 0) continue;
      const t = -b - Math.sqrt(disc);
      if (t > 0.02 && t < bestT) {
        bestT = t;
        hitPiece = p;
      }
    }

    const lim = BOARD_HALF - sr;
    let wallT = 1e9;
    if (nx > 1e-6) wallT = Math.min(wallT, (lim - ox) / nx);
    if (nx < -1e-6) wallT = Math.min(wallT, (-lim - ox) / nx);
    if (nz > 1e-6) wallT = Math.min(wallT, (lim - oz) / nz);
    if (nz < -1e-6) wallT = Math.min(wallT, (-lim - oz) / nz);

    if (hitPiece && bestT < wallT) {
      const hitX = ox + nx * bestT;
      const hitZ = oz + nz * bestT;
      const ddx = hitPiece.x - hitX;
      const ddz = hitPiece.z - hitZ;
      const dlen = Math.hypot(ddx, ddz) || 1;
      return {
        hitKind: 'piece',
        hitPieceKind: hitPiece.kind,
        hitX,
        hitZ,
        targetX: hitPiece.x,
        targetZ: hitPiece.z,
        deflectDx: ddx / dlen,
        deflectDz: ddz / dlen,
        lim
      };
    }

    const t = Math.max(0, wallT);
    return {
      hitKind: 'wall',
      hitX: ox + nx * t,
      hitZ: oz + nz * t,
      targetX: null,
      targetZ: null,
      deflectDx: nx,
      deflectDz: nz,
      lim
    };
  }

  // Ray-cast aim preview against active coins and board walls (+ optional 2nd bank rebound)
  function computeAimPreview(match, sx, sz, dx, dz, withBank) {
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return null;
    const nx = dx / len;
    const nz = dz / len;
    const sr = match.striker ? match.striker.r : STRIKER_RADIUS;

    const first = raycastFirst(match, sx, sz, nx, nz, sr);
    const out = {
      hitKind: first.hitKind,
      hitPieceKind: first.hitPieceKind || null,
      hitX: first.hitX,
      hitZ: first.hitZ,
      targetX: first.targetX,
      targetZ: first.targetZ,
      deflectDx: first.deflectDx,
      deflectDz: first.deflectDz
    };

    if (withBank && first.hitKind === 'wall') {
      const rx = Math.abs(first.hitX) >= first.lim - 0.03 ? -nx : nx;
      const rz = Math.abs(first.hitZ) >= first.lim - 0.03 ? -nz : nz;
      const second = raycastFirst(match, first.hitX + rx * 0.03, first.hitZ + rz * 0.03, rx, rz, sr);
      out.bankHitKind = second.hitKind;
      out.bankHitX = second.hitX;
      out.bankHitZ = second.hitZ;
      out.bankTargetX = second.targetX;
      out.bankTargetZ = second.targetZ;
      out.bankDeflectDx = second.deflectDx;
      out.bankDeflectDz = second.deflectDz;
    }

    return out;
  }

  function isLineClear(match, ax, az, bx, bz, clearance, ignoreA, ignoreB) {
    const abx = bx - ax;
    const abz = bz - az;
    const len = Math.hypot(abx, abz);
    if (len < 1e-5) return true;
    const nx = abx / len;
    const nz = abz / len;

    for (let i = 0; i < match.pieces.length; i++) {
      const p = match.pieces[i];
      if (p.state !== 'active' || p === ignoreA || p === ignoreB) continue;
      const apx = p.x - ax;
      const apz = p.z - az;
      const proj = apx * nx + apz * nz;
      if (proj < 0.05 || proj > len - 0.05) continue;
      const perp = Math.abs(apx * (-nz) + apz * nx);
      if (perp < p.r + clearance) return false;
    }
    return true;
  }

  // Deterministic pseudo-jitter helper for AI difficulty variation (kept outside physics!)
  function computeAIShot(match, seat, difficulty) {
    const z = seat === 0 ? BASELINE_Z : -BASELINE_Z;
    const ownKind = seat === 0 ? 'white' : 'black';
    const queenCoverNeeded = match.queen && match.queenState === 'pending_cover' && match.queenOwner === seat;

    // Opening break shot
    if (match.shotCount === 0) {
      const spread = (difficulty === 'casual') ? 0.25 : 0.09;
      return {
        sx: seat === 0 ? 0.14 : -0.14,
        dx: (Math.random() - 0.5) * spread,
        dz: seat === 0 ? -1 : 1,
        power: 0.94
      };
    }

    const candidates = [];
    for (let i = 0; i < match.pieces.length; i++) {
      const p = match.pieces[i];
      if (p.state !== 'active' || p.kind === 'striker') continue;
      let priority = 0;
      if (p.kind === 'queen') {
        if (!queenCoverNeeded && match.queenState === 'board') {
          priority = match.ruleMode === 'freestyle' ? 1.8 : 1.5;
        }
      } else if (match.ruleMode === 'freestyle') {
        priority = p.kind === 'white' ? 1.4 : 1.0;
      } else if (p.kind === ownKind) {
        priority = queenCoverNeeded ? 2.4 : 1.5;
      }
      if (priority <= 0) continue;

      for (let pi = 0; pi < 4; pi++) {
        const pk = POCKETS[pi];
        const cpX = pk.x - p.x;
        const cpZ = pk.z - p.z;
        const cpDist = Math.hypot(cpX, cpZ);
        if (cpDist < 0.2) continue;
        const cpNx = cpX / cpDist;
        const cpNz = cpZ / cpDist;

        // Ghost ball point behind target coin
        const contactDist = STRIKER_RADIUS + p.r;
        const gx = p.x - cpNx * contactDist;
        const gz = p.z - cpNz * contactDist;
        if (Math.abs(gx) > BOARD_HALF - STRIKER_RADIUS || Math.abs(gz) > BOARD_HALF - STRIKER_RADIUS) continue;
        if (!isLineClear(match, p.x, p.z, pk.x, pk.z, p.r * 0.85, p, match.striker)) continue;

        for (let xi = 0; xi < 15; xi++) {
          const sx = -BASELINE_X_LIMIT + (xi / 14) * (BASELINE_X_LIMIT * 2);
          if (!match.isStrikerClear(sx, z)) continue;

          const sgX = gx - sx;
          const sgZ = gz - z;
          const sgDist = Math.hypot(sgX, sgZ);
          if (sgDist < 0.35) continue;
          const sgNx = sgX / sgDist;
          const sgNz = sgZ / sgDist;

          // Avoid almost-parallel cuts or shooting straight back off the baseline into own pockets
          const cutDot = sgNx * cpNx + sgNz * cpNz;
          if (cutDot < 0.34) continue;

          if (!isLineClear(match, sx, z, gx, gz, STRIKER_RADIUS * 0.88, p, match.striker)) continue;

          // Estimate shot power
          const rawPower = clamp(0.32 + (sgDist + cpDist * 1.15) * 0.055 / Math.max(0.45, cutDot), 0.38, 0.96);

          // Check foul penalty risk (if striker straight-through heads right into a pocket)
          let foulRisk = 0;
          const forwardZ = seat === 0 ? -1 : 1;
          if (sgNz * forwardZ < -0.2) foulRisk = 0.5;

          const x2Bonus = pi === match.x2Pocket ? 0.65 : 0;
          const score = priority * (1.2 + x2Bonus) * cutDot - (sgDist + cpDist) * 0.08 - foulRisk;
          candidates.push({ sx, dx: sgNx, dz: sgNz, power: rawPower, score });
        }
      }
    }

    let best;
    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score);
      const topPool = difficulty === 'casual' ? Math.min(4, candidates.length) : 1;
      best = candidates[Math.floor(Math.random() * topPool)];
    } else {
      // Fallback: aim directly at the nearest own/target coin to open up the table
      let target = null;
      let bestDist = 1e9;
      for (let i = 0; i < match.pieces.length; i++) {
        const p = match.pieces[i];
        if (p.state !== 'active' || p.kind === 'striker') continue;
        if (match.ruleMode !== 'freestyle' && p.kind !== ownKind && p.kind !== 'queen') continue;
        const d = Math.hypot(p.x, p.z - z);
        if (d < bestDist) {
          bestDist = d;
          target = p;
        }
      }
      const sx = match.findClearBaselineX(seat, target ? clamp(target.x * 0.5, -2.5, 2.5) : 0);
      const tx = target ? target.x : 0;
      const tz = target ? target.z : 0;
      const vx = tx - sx;
      const vz = tz - z;
      const vlen = Math.hypot(vx, vz) || 1;
      best = { sx, dx: vx / vlen, dz: vz / vlen, power: 0.72 };
    }

    // Apply human-like angular inaccuracy based on difficulty
    const maxDeg = difficulty === 'casual' ? 4.2 : (difficulty === 'king' ? 0.35 : 1.25);
    const jitter = (Math.random() * 2 - 1) * maxDeg * Math.PI / 180;
    const cosJ = Math.cos(jitter);
    const sinJ = Math.sin(jitter);
    const rdx = best.dx * cosJ - best.dz * sinJ;
    const rdz = best.dx * sinJ + best.dz * cosJ;

    return {
      sx: round3(best.sx),
      dx: round3(rdx),
      dz: round3(rdz),
      power: round3(clamp(best.power + (Math.random() - 0.5) * 0.08, 0.32, 0.98))
    };
  }

  const TOURNAMENT_ROUNDS = [
    { round: 1, title: 'Quarterfinal', opponent: 'Jaipur Challenger', arenaId: 'jaipur', diff: 'casual', ruleMode: 'classic', reward: 35 },
    { round: 2, title: 'Semifinal', opponent: 'Delhi Strategist', arenaId: 'delhi', diff: 'pro', ruleMode: 'classic', reward: 60 },
    { round: 3, title: 'Championship Final', opponent: 'Dubai Grandmaster', arenaId: 'dubai', diff: 'king', ruleMode: 'classic', reward: 120 }
  ];

  const TRICK_SHOTS = [
    {
      id: 'twin-pocket',
      name: 'The Twin Pocket',
      description: 'Pocket both white coins cleanly into the top corners.',
      arenaId: 'mumbai',
      x2Pocket: 1,
      par: 2,
      maxShots: 5,
      setup: [
        { kind: 'white', x: -2.2, z: -2.0 },
        { kind: 'white', x: 2.2, z: -2.0 }
      ]
    },
    {
      id: 'royal-cover',
      name: "Queen's Gambit",
      description: 'Pocket the crimson Queen and white coin to finish the royal cover.',
      arenaId: 'jaipur',
      x2Pocket: 0,
      par: 2,
      maxShots: 5,
      setup: [
        { kind: 'queen', x: -1.6, z: -1.6 },
        { kind: 'white', x: 1.5, z: -1.8 }
      ]
    },
    {
      id: 'cushion-bank',
      name: 'Rosewood Bank',
      description: 'Black blockers guard the line—bank off the right rail or slice past them.',
      arenaId: 'london',
      x2Pocket: 1,
      par: 2,
      maxShots: 5,
      setup: [
        { kind: 'white', x: 3.1, z: -2.6 },
        { kind: 'black', x: 1.85, z: -0.22 },
        { kind: 'black', x: 2.65, z: -0.56 }
      ]
    },
    {
      id: 'x2-diamond',
      name: '2× Diamond Break',
      description: 'Clear all 3 clustered coins aimed toward the golden 2× corner pocket.',
      arenaId: 'dubai',
      x2Pocket: 1,
      par: 3,
      maxShots: 6,
      setup: [
        { kind: 'white', x: 2.15, z: -2.05 },
        { kind: 'white', x: 2.89, z: -2.05 },
        { kind: 'white', x: 2.52, z: -2.69 }
      ]
    },
    {
      id: 'grandmaster-sweep',
      name: 'Grandmaster Sweep',
      description: 'Pocket the Queen and all 4 white coins across the Delhi Royal table.',
      arenaId: 'delhi',
      x2Pocket: 0,
      par: 4,
      maxShots: 7,
      setup: [
        { kind: 'queen', x: 0, z: -0.8 },
        { kind: 'white', x: -2.4, z: -2.4 },
        { kind: 'white', x: 2.4, z: -2.4 },
        { kind: 'white', x: -1.3, z: 0.2 },
        { kind: 'white', x: 1.3, z: 0.2 }
      ]
    }
  ];

  function createTrickShotMatch(challengeId) {
    const ch = TRICK_SHOTS.find((c) => c.id === challengeId) || TRICK_SHOTS[0];
    const m = new CarromMatch({
      ruleMode: 'classic',
      arenaId: ch.arenaId,
      x2Pocket: ch.x2Pocket
    });

    // Pocket all non-striker coins first
    for (let i = 0; i < m.pieces.length; i++) {
      const p = m.pieces[i];
      if (p.kind !== 'striker') {
        p.state = 'pocketed';
        p.vx = 0;
        p.vz = 0;
      }
    }

    let hasQueen = false;
    let targetTotal = 0;
    const whitePool = m.pieces.filter((p) => p.kind === 'white');
    const blackPool = m.pieces.filter((p) => p.kind === 'black');
    const queenPiece = m.pieces.find((p) => p.kind === 'queen') || null;
    let wIdx = 0;
    let bIdx = 0;

    for (let i = 0; i < ch.setup.length; i++) {
      const s = ch.setup[i];
      if (s.kind === 'queen' && queenPiece) {
        queenPiece.state = 'active';
        queenPiece.x = s.x;
        queenPiece.z = s.z;
        hasQueen = true;
        targetTotal++;
      } else if (s.kind === 'white' && wIdx < whitePool.length) {
        const wp = whitePool[wIdx++];
        wp.state = 'active';
        wp.x = s.x;
        wp.z = s.z;
        targetTotal++;
      } else if (s.kind === 'black' && bIdx < blackPool.length) {
        const bp = blackPool[bIdx++];
        bp.state = 'active';
        bp.x = s.x;
        bp.z = s.z;
      }
    }

    m.queen = hasQueen ? queenPiece : null;
    m.queenState = hasQueen ? 'board' : 'none';
    m.queenOwner = null;
    m.striker.state = 'active';
    m.striker.x = 0;
    m.striker.z = BASELINE_Z;
    m.striker.vx = 0;
    m.striker.vz = 0;
    m.coinsPotted = [0, 0];
    m.points = [0, 0];
    m.challenge = {
      id: ch.id,
      name: ch.name,
      description: ch.description,
      par: ch.par,
      maxShots: ch.maxShots,
      targetTotal
    };
    m.challengeStars = 0;
    return m;
  }

  function createPracticeMatch(arenaId) {
    const m = new CarromMatch({
      ruleMode: 'classic',
      arenaId: arenaId || 'mumbai',
      x2Pocket: -1,
      startTurn: 0
    });
    m.isPractice = true;
    for (let i = 0; i < m.pieces.length; i++) {
      const p = m.pieces[i];
      if (p.kind !== 'striker') {
        p.state = 'pocketed';
        p.vx = 0;
        p.vz = 0;
      }
    }
    const whitePool = m.pieces.filter((p) => p.kind === 'white');
    const blackPool = m.pieces.filter((p) => p.kind === 'black');
    const queenPiece = m.pieces.find((p) => p.kind === 'queen') || null;
    const starter = [
      { kind: 'queen', x: 0, z: 0 },
      { kind: 'white', x: -1.65, z: -1.45 },
      { kind: 'white', x: 1.85, z: -1.35 },
      { kind: 'white', x: 0.25, z: -2.5 },
      { kind: 'black', x: -2.15, z: 0.35 },
      { kind: 'black', x: 2.1, z: 0.55 },
      { kind: 'black', x: -0.95, z: -2.1 }
    ];
    let wi = 0, bi = 0;
    for (const s of starter) {
      if (s.kind === 'queen' && queenPiece) {
        queenPiece.state = 'active'; queenPiece.x = s.x; queenPiece.z = s.z;
      } else if (s.kind === 'white' && wi < whitePool.length) {
        whitePool[wi].state = 'active'; whitePool[wi].x = s.x; whitePool[wi].z = s.z; wi++;
      } else if (s.kind === 'black' && bi < blackPool.length) {
        blackPool[bi].state = 'active'; blackPool[bi].x = s.x; blackPool[bi].z = s.z; bi++;
      }
    }
    m.queen = queenPiece;
    m.queenState = queenPiece ? 'board' : 'none';
    m.striker.state = 'active';
    m.striker.x = 0;
    m.striker.z = BASELINE_Z;
    return m;
  }

  return {
    FIXED_DT,
    SUBSTEPS,
    BOARD_HALF,
    POCKET_POS,
    POCKET_RADIUS,
    POCKETS,
    COIN_RADIUS,
    STRIKER_RADIUS,
    COIN_MASS,
    STRIKER_MASS,
    BASELINE_Z,
    BASELINE_X_LIMIT,
    MIN_STRIKE_SPEED,
    MAX_STRIKE_SPEED,
    WALL_RESTITUTION,
    PIECE_RESTITUTION,
    FREESTYLE_TARGET,
    MATCH_FORMATS,
    ARENAS,
    WORLD_TOUR_IDS,
    STRIKER_SKINS,
    PUCK_SKINS,
    AVATARS,
    TOURNAMENT_ROUNDS,
    TRICK_SHOTS,
    getArena,
    getStrikerSkin,
    getPuckSkin,
    getMatchFormat,
    normalizeShotTimes,
    CarromMatch,
    createTrickShotMatch,
    createPracticeMatch,
    computeAimPreview,
    computeAIShot
  };
});
