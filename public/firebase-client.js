/* =========================================================
   Carrom King 3D — Optional Firebase Auth & Firestore Sync
   Only activates on http/https when /firebase-applet-config.json exists.
   ========================================================= */

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

let authRef = null;
let dbRef = null;
let currentUser = null;
let firestoreMod = null;

function handleFirestoreError(error, operationType, path) {
  const u = authRef ? authRef.currentUser : null;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u ? u.uid : null,
      email: u ? u.email : null,
      emailVerified: u ? u.emailVerified : null,
      isAnonymous: u ? u.isAnonymous : null,
      tenantId: u ? u.tenantId : null,
      providerInfo: (u && Array.isArray(u.providerData))
        ? u.providerData.map((p) => ({ providerId: p.providerId, email: p.email }))
        : []
    }
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function syncPlayerToFirestore(user, localProfile) {
  if (!dbRef || !firestoreMod || !user) return;
  const path = `players/${user.uid}`;
  try {
    const { doc, setDoc } = firestoreMod;
    const ref = doc(dbRef, 'players', user.uid);
    const payload = {
      uid: user.uid,
      name: String((localProfile && localProfile.name) || user.displayName || 'Champion').slice(0, 32),
      coins: Math.max(0, Math.min(100000000, Number((localProfile && localProfile.coins) || 10000))),
      lvl: Math.max(1, Math.min(999, Number((localProfile && localProfile.lvl) || 1))),
      wins: Math.max(0, Math.min(1000000, Number((localProfile && localProfile.wins) || 0))),
      strikerSkin: String((localProfile && localProfile.strikerSkin) || 'filigree').slice(0, 32),
      updatedAt: Date.now()
    };
    await setDoc(ref, payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function loadPlayerFromFirestore(user) {
  if (!dbRef || !firestoreMod || !user) return null;
  const path = `players/${user.uid}`;
  try {
    const { doc, getDoc } = firestoreMod;
    const snap = await getDoc(doc(dbRef, 'players', user.uid));
    return snap.exists() ? snap.data() : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

async function initFirebaseClient() {
  const btn = document.getElementById('btnGoogleAuth');
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;

  let config = null;
  try {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    if (!res.ok) return;
    config = await res.json();
  } catch (_) {
    return;
  }
  if (!config || !config.apiKey || !config.projectId) return;

  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js')
    ]);

    const app = appMod.initializeApp(config);
    authRef = authMod.getAuth(app);
    dbRef = config.firestoreDatabaseId
      ? fsMod.getFirestore(app, config.firestoreDatabaseId)
      : fsMod.getFirestore(app);
    firestoreMod = fsMod;

    if (btn) {
      btn.classList.remove('hidden');
      btn.addEventListener('click', async () => {
        if (!authRef) return;
        if (currentUser) {
          await authMod.signOut(authRef);
          return;
        }
        if (location.hostname === '127.0.0.1') {
          alert('Google Sign-In requires http://localhost (not 127.0.0.1) or the live Cloud Run URL.');
          return;
        }
        try {
          const provider = new authMod.GoogleAuthProvider();
          await authMod.signInWithPopup(authRef, provider);
        } catch (err) {
          console.warn('Google Sign-In cancelled or failed:', err && err.message ? err.message : err);
        }
      });
    }

    authMod.onAuthStateChanged(authRef, async (user) => {
      currentUser = user || null;
      if (btn) {
        if (user) {
          const first = String(user.displayName || 'Player').split(' ')[0].slice(0, 10);
          btn.textContent = `✓ ${first}`;
          btn.title = `Signed in as ${user.email || user.displayName} (click to sign out)`;
        } else {
          btn.textContent = 'G Sign In';
          btn.title = 'Sign in with Google to save coins & profile';
        }
      }
      if (user) {
        try {
          const remote = await loadPlayerFromFirestore(user);
          if (remote && typeof window.carromApplyCloudProfile === 'function') {
            window.carromApplyCloudProfile(remote);
          } else if (typeof window.carromGetLocalProfile === 'function') {
            await syncPlayerToFirestore(user, window.carromGetLocalProfile());
          }
        } catch (_) {}
      }
    });

    window.carromFirebaseSyncProfile = (profile) => {
      if (currentUser) {
        syncPlayerToFirestore(currentUser, profile).catch(() => {});
      }
    };
  } catch (err) {
    console.warn('Firebase Web SDK unavailable:', err && err.message ? err.message : err);
  }
}

initFirebaseClient();
