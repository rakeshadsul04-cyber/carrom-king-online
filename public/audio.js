/* =========================================================
   Carrom King Online — Procedural Web Audio Foley Engine
   Zero external audio assets required.
   ========================================================= */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'carrom_king_muted_v1';
  let ctx = null;
  let noiseBuf = null;
  let muted = false;
  let lastClackTime = 0;
  let lastWallTime = 0;
  let lastTickTime = 0;

  try {
    muted = localStorage.getItem(STORAGE_KEY) === '1';
  } catch (_) {}

  function ensureContext() {
    if (muted) return null;
    if (!ctx) {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      // Build 150ms filtered noise buffer for woody transients & leather rattle
      const len = Math.floor(ctx.sampleRate * 0.15);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.04));
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function unlock() {
    if (!muted) ensureContext();
  }

  function setMuted(val) {
    muted = !!val;
    try { localStorage.setItem(STORAGE_KEY, muted ? '1' : '0'); } catch (_) {}
    return muted;
  }

  function isMuted() {
    return muted;
  }

  function toggleMute() {
    return setMuted(!muted);
  }

  function playClack(impulse) {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;
    if (now - lastClackTime < 0.022) return;
    lastClackTime = now;

    const norm = Math.max(0.08, Math.min(1, (impulse || 4) / 18));

    // Crisp hardwood/acrylic transient burst
    if (noiseBuf) {
      const src = c.createBufferSource();
      src.buffer = noiseBuf;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650 + norm * 900, now);
      bp.Q.setValueAtTime(2.8, now);
      const ng = c.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.28 * norm, now + 0.002);
      ng.gain.exponentialRampToValueAtTime(0.0008, now + 0.032);
      src.connect(bp).connect(ng).connect(c.destination);
      src.start(now);
      src.stop(now + 0.045);
    }

    // Resonant turned-wood body knock
    const osc = c.createOscillator();
    osc.type = 'triangle';
    const baseFreq = 920 + norm * 420 + (Math.random() - 0.5) * 90;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.038);
    const og = c.createGain();
    og.gain.setValueAtTime(0.001, now);
    og.gain.linearRampToValueAtTime(0.22 * norm, now + 0.002);
    og.gain.exponentialRampToValueAtTime(0.0008, now + 0.048);
    osc.connect(og).connect(c.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  function playWall(impulse) {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;
    if (now - lastWallTime < 0.03) return;
    lastWallTime = now;

    const norm = Math.max(0.08, Math.min(1, (impulse || 3) / 16));
    const osc = c.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(215 + norm * 75, now);
    osc.frequency.exponentialRampToValueAtTime(88, now + 0.075);
    const g = c.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.30 * norm, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.09);
    osc.connect(g).connect(c.destination);
    osc.start(now);
    osc.stop(now + 0.10);

    if (noiseBuf) {
      const src = c.createBufferSource();
      src.buffer = noiseBuf;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(620 + norm * 320, now);
      const ng = c.createGain();
      ng.gain.setValueAtTime(0.12 * norm, now);
      ng.gain.exponentialRampToValueAtTime(0.0008, now + 0.04);
      src.connect(lp).connect(ng).connect(c.destination);
      src.start(now);
      src.stop(now + 0.05);
    }
  }

  function playPocket(isQueen, isX2, isFoul) {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;

    if (isFoul) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(190, now);
      o.frequency.exponentialRampToValueAtTime(92, now + 0.28);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(480, now);
      const g = c.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.16, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.30);
      o.connect(lp).connect(g).connect(c.destination);
      o.start(now);
      o.stop(now + 0.32);
      return;
    }

    // Leather net drop rattle
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.045;
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(280 - i * 45, t);
      o.frequency.exponentialRampToValueAtTime(110, t + 0.05);
      const g = c.createGain();
      g.gain.setValueAtTime(0.14 * (1 - i * 0.25), t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.06);
      o.connect(g).connect(c.destination);
      o.start(t);
      o.stop(t + 0.07);
    }

    // Pleasant golden chime on coin pocket (brighter for Queen / x2)
    const notes = isQueen ? [523.25, 659.25, 783.99, 1046.5] : (isX2 ? [587.33, 880, 1174.66] : [523.25, 659.25]);
    notes.forEach((freq, idx) => {
      const t = now + 0.05 + idx * 0.055;
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(isQueen ? 0.14 : 0.10, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.32);
      o.connect(g).connect(c.destination);
      o.start(t);
      o.stop(t + 0.35);
    });
  }

  function playQueenCover() {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    chord.forEach((freq, idx) => {
      const t = now + idx * 0.06;
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.55);
      o.connect(g).connect(c.destination);
      o.start(t);
      o.stop(t + 0.58);
    });
  }

  function playWin() {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;
    const fanfare = [392.0, 523.25, 659.25, 783.99, 1046.5];
    fanfare.forEach((freq, idx) => {
      const t = now + idx * 0.085;
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.15, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.7);
      o.connect(g).connect(c.destination);
      o.start(t);
      o.stop(t + 0.75);
    });
  }

  function playSlideTick() {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;
    if (now - lastTickTime < 0.05) return;
    lastTickTime = now;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(480, now);
    o.frequency.exponentialRampToValueAtTime(220, now + 0.018);
    const g = c.createGain();
    g.gain.setValueAtTime(0.045, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.022);
    o.connect(g).connect(c.destination);
    o.start(now);
    o.stop(now + 0.028);
  }

  root.CarromAudio = {
    unlock,
    setMuted,
    isMuted,
    toggleMute,
    playClack,
    playWall,
    playPocket,
    playQueenCover,
    playWin,
    playSlideTick
  };
})(window);
