/* =========================================================
   Carrom King Online — Optional Firebase Admin & Firestore Store
   Gracefully degrades to in-memory mode in local unit tests.
   ========================================================= */
'use strict';

const fs = require('fs');
const path = require('path');

function createFirebaseStore(opts = {}) {
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const configPath = path.resolve(__dirname, '../firebase-applet-config.json');

  let config = null;
  try {
    if (fs.existsSync(configPath)) {
      config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch (err) {
    log('Firebase config read skipped:', err.message);
  }

  const shouldEnable =
    !opts.disableFirebase &&
    !!config &&
    !!(process.env.K_SERVICE || process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIRESTORE_EMULATOR_HOST || opts.forceFirebase);

  if (!shouldEnable) {
    return {
      enabled: false,
      config,
      async loadLeaderboard() { return null; },
      async saveLeaderboardEntries() {},
      async saveMatchRecord() {},
      async verifyToken() { return null; }
    };
  }

  let db = null;
  let auth = null;
  try {
    const { initializeApp, getApps } = require('firebase-admin/app');
    const { getFirestore } = require('firebase-admin/firestore');
    const { getAuth } = require('firebase-admin/auth');

    const app = getApps().length
      ? getApps()[0]
      : initializeApp({ projectId: config.projectId });
    db = config.firestoreDatabaseId
      ? getFirestore(app, config.firestoreDatabaseId)
      : getFirestore(app);
    auth = getAuth(app);
    log(`Firebase Admin initialized (project=${config.projectId}, db=${config.firestoreDatabaseId || '(default)'})`);
  } catch (err) {
    log('Firebase Admin init failed, falling back to memory:', err.message);
    return {
      enabled: false,
      config,
      async loadLeaderboard() { return null; },
      async saveLeaderboardEntries() {},
      async saveMatchRecord() {},
      async verifyToken() { return null; }
    };
  }

  function safeDocId(name) {
    return String(name || 'player')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'player';
  }

  async function loadLeaderboard(seedEntries) {
    try {
      const snap = await db.collection('leaderboard').orderBy('trophies', 'desc').limit(20).get();
      if (snap.empty && Array.isArray(seedEntries) && seedEntries.length) {
        const batch = db.batch();
        for (const entry of seedEntries) {
          const ref = db.collection('leaderboard').doc(safeDocId(entry.name));
          batch.set(ref, {
            name: String(entry.name).slice(0, 32),
            avatar: Number(entry.avatar) || 0,
            lvl: Number(entry.lvl) || 1,
            trophies: Number(entry.trophies) || 1500,
            wins: Number(entry.wins) || 0,
            winRate: Number(entry.winRate) || 50,
            arena: String(entry.arena || 'Mumbai Club').slice(0, 40),
            updatedAt: Date.now()
          }, { merge: true });
        }
        await batch.commit();
        return null;
      }
      const list = [];
      snap.forEach((doc) => {
        const d = doc.data();
        list.push({
          rank: list.length + 1,
          name: String(d.name || doc.id),
          avatar: Number(d.avatar) || 0,
          lvl: Number(d.lvl) || 1,
          trophies: Number(d.trophies) || 1500,
          wins: Number(d.wins) || 0,
          winRate: Number(d.winRate) || 50,
          arena: String(d.arena || 'Mumbai Club')
        });
      });
      return list;
    } catch (err) {
      log('Firestore loadLeaderboard error:', err.message);
      return null;
    }
  }

  async function saveLeaderboardEntries(entries) {
    try {
      const batch = db.batch();
      for (const entry of entries) {
        if (!entry || !entry.name) continue;
        const ref = db.collection('leaderboard').doc(safeDocId(entry.name));
        batch.set(ref, {
          name: String(entry.name).slice(0, 32),
          avatar: Number(entry.avatar) || 0,
          lvl: Number(entry.lvl) || 1,
          trophies: Number(entry.trophies) || 1500,
          wins: Number(entry.wins) || 0,
          winRate: Number(entry.winRate) || 50,
          arena: String(entry.arena || 'Mumbai Club').slice(0, 40),
          updatedAt: Date.now()
        }, { merge: true });
      }
      await batch.commit();
    } catch (err) {
      log('Firestore saveLeaderboardEntries error:', err.message);
    }
  }

  async function saveMatchRecord(record) {
    try {
      if (!record || !record.id) return;
      await db.collection('matches').doc(String(record.id).slice(0, 64)).set({
        code: String(record.code || '').slice(0, 16),
        arenaId: String(record.arenaId || 'mumbai').slice(0, 32),
        ruleMode: String(record.ruleMode || 'classic').slice(0, 24),
        winnerName: String(record.winnerName || '').slice(0, 32),
        loserName: String(record.loserName || '').slice(0, 32),
        points: Array.isArray(record.points) ? record.points.slice(0, 2).map(Number) : [0, 0],
        finishedAt: Date.now()
      });
    } catch (err) {
      log('Firestore saveMatchRecord error:', err.message);
    }
  }

  async function verifyToken(idToken) {
    if (!idToken || !auth) return null;
    try {
      return await auth.verifyIdToken(idToken);
    } catch (_) {
      return null;
    }
  }

  return {
    enabled: true,
    config,
    loadLeaderboard,
    saveLeaderboardEntries,
    saveMatchRecord,
    verifyToken
  };
}

module.exports = { createFirebaseStore };
