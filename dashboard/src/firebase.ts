import { initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';

export type Fb = { app: FirebaseApp; auth: Auth; db: Firestore; emulator: boolean };

const env = import.meta.env;

/**
 * Dev: config comes from VITE_* vars. Firebase Hosting: from the reserved
 * /__/firebase/init.json, so the deployed site needs no build-time secrets.
 */
async function loadConfig(): Promise<FirebaseOptions> {
  if (env.VITE_FIREBASE_PROJECT_ID) {
    return {
      apiKey: env.VITE_FIREBASE_API_KEY || 'demo-key',
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || undefined,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID || undefined,
    };
  }
  const res = await fetch('/__/firebase/init.json');
  if (!res.ok) throw new Error('No Firebase config. Set VITE_FIREBASE_* in dashboard/.env.local.');
  return res.json();
}

let pending: Promise<Fb> | null = null;

export function initFirebase(): Promise<Fb> {
  pending ??= loadConfig().then((config) => {
    const app = initializeApp(config);
    const auth = getAuth(app);
    const db = getFirestore(app);
    // Served by the local Hosting emulator (no VITE_* config) → use the local emulators too, like web/app.js.
    const servedLocally = !env.VITE_FIREBASE_PROJECT_ID && ['localhost', '127.0.0.1'].includes(location.hostname);
    const host = env.VITE_EMULATOR_HOST || (servedLocally ? location.hostname : '');
    if (host) {
      connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
      connectFirestoreEmulator(db, host, 8080);
    }
    return { app, auth, db, emulator: Boolean(host) };
  });
  return pending;
}
