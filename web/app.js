// Plateful web claim page: opened from the GroupMe bot's link (/c/<postId>).
// No install, no account: Firebase anonymous auth gives each browser a stable
// id, and claims go through the same callable functions as the app, so the
// app and the web can never both get the last plate.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js';
import { connectAuthEmulator, getAuth, onAuthStateChanged, signInAnonymously } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js';
import {
  collection, connectFirestoreEmulator, doc, getFirestore, onSnapshot, query, runTransaction, serverTimestamp, setDoc, where,
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-functions.js';

const REGION = 'us-east1'; // must match functions/src/config.ts
// Where "get Plateful" sends people. Swap for the TestFlight / store link once there is one.
const GET_APP_URL = /android/i.test(navigator.userAgent)
  ? 'https://play.google.com/store/apps/details?id=host.exp.exponent'
  : 'https://apps.apple.com/app/expo-go/id982107779';
const TAGS = { vegetarian: 'Vegetarian', vegan: 'Vegan', halal: 'Halal', nuts: 'Contains nuts' };

const $ = (id) => document.getElementById(id);
const show = (el, on = true) => { (typeof el === 'string' ? $(el) : el).hidden = !on; };
const postId = location.pathname.match(/\/c\/([^/?#]+)/)?.[1] ?? new URLSearchParams(location.search).get('p');

let buildings = {};
let post = null;
let claims = [];
let uid = null;
let busy = false;
let expiring = null;
const surveyed = new Set(JSON.parse(localStorage.getItem('plateful.surveyed') || '[]'));

// ---------------------------------------------------------------- boot
const config = await fetch('/__/firebase/init.json').then((r) => r.json());
const app = initializeApp(config);
const auth = getAuth(app);
const db = getFirestore(app);
const fns = getFunctions(app, REGION);
const local = ['localhost', '127.0.0.1'].includes(location.hostname) || location.hostname.endsWith('.local');
if (local) {
  const host = location.hostname;
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
  connectFunctionsEmulator(fns, host, 5001);
}
const claimFn = httpsCallable(fns, 'claimPlate');
const resolveFn = httpsCallable(fns, 'resolveClaim');

fetch('/buildings.json').then((r) => r.json()).then((d) => {
  buildings = Object.fromEntries(d.buildings.map((b) => [b.id, b.name]));
  render();
}).catch(() => {});

if (!postId) {
  show('loading', false); show('missing');
} else {
  onAuthStateChanged(auth, (user) => {
    if (!user) { signInAnonymously(auth).catch(showError); return; }
    if (uid) return;
    uid = user.uid;
    logEvent('link_opened', { referrer: document.referrer || null });
    listen();
  });
}

function listen() {
  onSnapshot(doc(db, 'posts', postId), (snap) => {
    show('loading', false);
    if (!snap.exists()) { show('post', false); show('actions', false); show('missing'); return; }
    post = snap.data();
    render();
  }, showError);
  onSnapshot(query(collection(db, 'claims'), where('studentId', '==', uid), where('postId', '==', postId)), (snap) => {
    claims = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis());
    render();
  }, showError);
  setInterval(tick, 1000);
}

// ---------------------------------------------------------------- render
// Prefer the name saved on the post (custom and restored buildings), then the bundled list.
const place = (p) => [p.buildingName || buildings[p.building] || p.building, p.room].filter(Boolean).join(' ');
const ago = (ms) => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)}h ${m % 60}m ago`;
};
const activeClaim = () => claims.find((c) => c.status === 'active') || null;

function render() {
  if (!post) return;
  show('post'); show('actions');
  const live = post.status === 'active' && post.expiresAt.toMillis() > Date.now();
  const active = activeClaim();
  const latest = claims[0] || null;

  document.title = `${post.food || 'Free food'}, ${place(post)} | Plateful`;
  $('food').textContent = post.food || 'Free food';
  $('place').textContent = place(post);
  $('served').textContent = live ? `Served ${ago(post.servedAt.toMillis())}` : 'Closed';
  show('live-dot', live);
  $('tags').textContent = (post.tags || []).map((t) => TAGS[t] || t).join(' · ');
  if (post.photoUrl) { $('photo').src = post.photoUrl; show('photo'); } else show('photo', false);
  $('plates').textContent = String(post.platesLeft);
  $('plates-label').textContent = post.platesLeft === 1 ? 'plate left' : 'plates left';
  show('closed', !live && !active);

  // Footer buttons
  show('claim', !active);
  show('pickup', !!active);
  show('release', !!active);
  show('claim-help', !active);
  $('claim').disabled = busy || !live || post.platesLeft <= 0;
  $('claim').textContent = !live ? 'This post is closed' : post.platesLeft <= 0 ? 'No plates left right now' : 'Claim a plate';
  $('pickup').disabled = $('release').disabled = busy;

  // Hold card
  show('hold', !!active);
  if (active) $('hold-help').textContent = `Head to ${place(post)}, then tap "I picked it up".`;

  // Survey after a resolved claim we haven't asked about yet
  const needsSurvey = latest && latest.status !== 'active' && !surveyed.has(latest.id);
  show('survey', !!needsSurvey);
  if (needsSurvey && $('survey').dataset.claim !== latest.id) buildSurvey(latest);
  // The sticky footer would cover the survey's buttons; bring it back once answered or skipped.
  show('actions', !needsSurvey);
  tick();
}

function tick() {
  const active = activeClaim();
  if (!active) return;
  const total = active.expiresAt.toMillis() - active.createdAt.toMillis();
  const left = active.expiresAt.toMillis() - Date.now();
  const s = Math.max(0, Math.ceil(left / 1000));
  $('countdown').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  $('bar-fill').style.width = `${Math.max(0, (left / total) * 100)}%`;
  // Hold ran out on screen: expire it now instead of waiting for the minute sweep.
  if (left <= 0 && expiring !== active.id) {
    expiring = active.id;
    resolveFn({ claimId: active.id, action: 'expire' }).catch(() => {});
  }
}

// ---------------------------------------------------------------- actions
const ERRORS = {
  'functions/resource-exhausted': null, // use the server message ("No plates left." / "Someone just took the last plate.")
  'functions/already-exists': 'You already have a plate held here.',
  'functions/failed-precondition': 'This post just closed.',
};

async function run(fn) {
  if (busy) return;
  busy = true; show('error', false); render();
  try { await fn(); } catch (e) { showError(e); } finally { busy = false; render(); }
}

$('claim').addEventListener('click', () => run(async () => {
  await claimFn({ postId, source: 'web' });
}));
$('pickup').addEventListener('click', () => run(async () => {
  const c = activeClaim(); if (c) await resolveFn({ claimId: c.id, action: 'pickup' });
}));
$('release').addEventListener('click', () => {
  if (!confirm('Release your plate? It goes back to the count so someone else can claim it.')) return;
  run(async () => { const c = activeClaim(); if (c) await resolveFn({ claimId: c.id, action: 'release' }); });
});
$('get-app').addEventListener('click', (e) => {
  e.preventDefault();
  logEvent('get_app_tapped', {});
  setTimeout(() => { location.href = GET_APP_URL; }, 150);
});

function showError(e) {
  const code = e?.code;
  const msg = code in ERRORS ? (ERRORS[code] ?? e.message) : 'Something went wrong. Try again.';
  $('error').textContent = msg; show('error');
  if (!(code in ERRORS)) console.warn('[plateful]', e);
}

// Sequential event ids (e001, e002…): bump counters/events and write the event in one transaction.
const seqId = (prefix, n) => `${prefix}${String(n).padStart(3, '0')}`;

function logEvent(type, metadata) {
  if (!uid) return;
  const counterRef = doc(db, 'counters', 'events');
  runTransaction(db, async (tx) => {
    const n = ((await tx.get(counterRef)).data()?.last ?? 0) + 1;
    tx.set(counterRef, { last: n });
    tx.set(doc(db, 'events', seqId('e', n)), {
      type, postId, userId: uid, timestamp: serverTimestamp(), clientTimestamp: Date.now(), source: 'web', metadata,
    });
  }).catch(() => {});
}

// ---------------------------------------------------------------- survey (same questions as the app)
function buildSurvey(claim) {
  const pickedUp = claim.status === 'picked_up';
  const box = $('survey'); box.dataset.claim = claim.id;
  $('survey-title').textContent = pickedUp ? 'Enjoy your plate' : claim.status === 'released' ? 'Plate released' : 'Your hold ran out';
  const qs = pickedUp
    ? [['food_was_there', 'Was the food there when you arrived?'], ['worth_the_walk', 'Was it worth the walk?'], ['would_use_link_again', 'Would you claim from a GroupMe link again?']]
    : [['would_use_link_again', 'Would you claim from a GroupMe link again?']];
  const answers = {};
  const wrap = $('survey-qs'); wrap.replaceChildren();
  for (const [key, label] of qs) {
    const q = document.createElement('p'); q.className = 'q'; q.textContent = label;
    const seg = document.createElement('div'); seg.className = 'seg';
    for (const v of ['yes', 'no']) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = v === 'yes' ? 'Yes' : 'No';
      b.setAttribute('aria-pressed', 'false');
      b.onclick = () => {
        answers[key] = v;
        seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        $('survey-done').disabled = qs.some(([k]) => !answers[k]);
      };
      seg.append(b);
    }
    wrap.append(q, seg);
  }
  $('survey-done').disabled = true;
  const finish = (save) => {
    surveyed.add(claim.id); localStorage.setItem('plateful.surveyed', JSON.stringify([...surveyed]));
    show('survey', false);
    render();
    if (save) {
      setDoc(doc(db, 'surveys', `student_${claim.id}`), {
        userId: uid, role: 'student', postId, claimId: claim.id, outcome: claim.status, source: 'web',
        answers: { food_was_there: answers.food_was_there ?? null, worth_the_walk: answers.worth_the_walk ?? null, keep_alerts_on: null, would_use_link_again: answers.would_use_link_again ?? null },
        createdAt: serverTimestamp(),
      }).catch(() => {});
      logEvent('survey_submitted', { role: 'student', claimId: claim.id, source: 'web', ...answers });
    }
  };
  $('survey-done').onclick = () => finish(true);
  $('survey-skip').onclick = () => finish(false);
}
