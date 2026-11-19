import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { useEffect, useState, type FormEvent } from 'react';
import { useLive } from './data';
import type { Fb } from './firebase';
import { ABTest } from './views/ABTest';
import { Events } from './views/Events';
import { Funnel } from './views/Funnel';
import { Organizers } from './views/Organizers';

const TABS = [
  ['funnel', 'Funnel'],
  ['events', 'Per event'],
  ['organizers', 'Organizers'],
  ['ab', 'A/B test'],
] as const;
type Tab = (typeof TABS)[number][0];

const tabFromHash = (): Tab => {
  const h = location.hash.replace('#', '');
  return (TABS.find(([id]) => id === h)?.[0] ?? 'funnel') as Tab;
};

type AuthState = { status: 'loading' } | { status: 'out' } | { status: 'denied'; user: User } | { status: 'ops'; user: User };

export function App({ fb }: { fb: Fb }) {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });

  useEffect(
    () =>
      onAuthStateChanged(fb.auth, async (user) => {
        if (!user) return setAuth({ status: 'out' });
        // Team accounts carry the custom claim role: 'ops' (functions/scripts/grant-ops.mjs).
        const token = await user.getIdTokenResult(true);
        setAuth(token.claims.role === 'ops' ? { status: 'ops', user } : { status: 'denied', user });
      }),
    [fb.auth],
  );

  if (auth.status === 'loading') return <div className="center muted">Loading…</div>;
  if (auth.status === 'out') return <SignIn fb={fb} />;
  if (auth.status === 'denied') {
    return (
      <div className="center">
        <div className="card narrow">
          <Brand />
          <h2>Team only</h2>
          <p className="muted">{auth.user.email} is not on the Plateful team. Ask a teammate to grant the ops role.</p>
          <button className="btn" onClick={() => signOut(fb.auth)}>Sign out</button>
        </div>
      </div>
    );
  }
  return <Dashboard fb={fb} user={auth.user} />;
}

function Dashboard({ fb, user }: { fb: Fb; user: User }) {
  const live = useLive(fb.db);
  const [tab, setTab] = useState<Tab>(tabFromHash);
  useEffect(() => {
    const on = () => setTab(tabFromHash());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  return (
    <div className="shell">
      <header className="top">
        <Brand />
        <nav>
          {TABS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
        <div className="who">
          <span className={`status ${live.error ? 'bad' : 'ok'}`}>
            <i /> {live.error ? 'Disconnected' : 'Live'}
          </span>
          {fb.emulator ? <span className="pill emulator" title="Local emulator, not production">Emulator</span> : null}
          <span className="muted">{user.email}</span>
          <button className="link" onClick={() => signOut(fb.auth)}>Sign out</button>
        </div>
      </header>
      <main>
        {live.error ? <p className="error">{live.error}</p> : null}
        {!live.ready ? (
          <p className="muted">Loading live data…</p>
        ) : tab === 'funnel' ? (
          <Funnel live={live} />
        ) : tab === 'events' ? (
          <Events live={live} />
        ) : tab === 'organizers' ? (
          <Organizers live={live} />
        ) : (
          <ABTest live={live} db={fb.db} email={user.email ?? user.uid} />
        )}
      </main>
    </div>
  );
}

function SignIn({ fb }: { fb: Fb }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signInWithEmailAndPassword(fb.auth, email.trim(), password);
    } catch {
      setError('Wrong email or password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center">
      <form className="card narrow" onSubmit={submit}>
        <Brand />
        <h2>Operations dashboard</h2>
        <p className="muted">Team accounts only.</p>
        <label>Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error ? <p className="error">{error}</p> : null}
        <button className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="mark" aria-hidden="true" />
      <span>Plateful <span className="muted">Ops</span></span>
    </div>
  );
}
