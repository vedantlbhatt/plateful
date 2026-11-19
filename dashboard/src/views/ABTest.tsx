import { doc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { ms, pct, type Claim, type Live } from '../data';

const DEFAULT_SPLIT = 0.5;
const validSplit = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : DEFAULT_SPLIT);

function variantStats(claims: Claim[]) {
  const picked = claims.filter((c) => c.status === 'picked_up');
  const expired = claims.filter((c) => c.status === 'expired');
  const late = picked.filter((c) => (ms(c.resolvedAt) ?? 0) - (ms(c.createdAt) ?? 0) > 8 * 60000).length;
  return {
    claims: claims.length,
    picked: picked.length,
    expired: expired.length,
    released: claims.filter((c) => c.status === 'released').length,
    late,
    lostMinutes: expired.reduce((n, c) => n + (c.holdMinutes ?? 0), 0),
  };
}

export function ABTest({ live, db, email }: { live: Live; db: Firestore; email: string }) {
  const split = validSplit(live.flags?.webHoldSplit);
  const [draft, setDraft] = useState(split);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(split), [split]);

  // The only write the dashboard can make: claimPlate reads this field on every web claim.
  async function save(next: number) {
    setSaving(true);
    setError(null);
    try {
      await setDoc(doc(db, 'config', 'flags'), { webHoldSplit: next, updatedAt: serverTimestamp(), updatedBy: email }, { merge: true });
    } catch (e) {
      setError((e as Error).message);
      setDraft(split);
    } finally {
      setSaving(false);
    }
  }

  const running = split > 0 && split < 1;
  const web = live.claims.filter((c) => c.source === 'web');
  const a = variantStats(web.filter((c) => c.holdVariant === 'web_A_8'));
  const b = variantStats(web.filter((c) => c.holdVariant === 'web_B_12'));
  const updated = ms(live.flags?.updatedAt ?? null);

  return (
    <section>
      <div className="card">
        <div className="card-head">
          <div>
            <h2>Web hold time A/B</h2>
            <p className="muted">Web claims from the GroupMe link get 8 minutes (A) or 12 minutes (B). App claims always get 8.</p>
          </div>
          <label className={`switch ${saving ? 'busy' : ''}`}>
            <input
              type="checkbox"
              role="switch"
              checked={running}
              disabled={saving}
              onChange={(e) => save(e.target.checked ? 0.5 : 1)}
            />
            <span className="track"><span className="thumb" /></span>
            <span className="switch-label">{running ? 'A/B test on' : 'A/B test off'}</span>
          </label>
        </div>

        <div className="split">
          <div className="split-now">
            <div className="tile-label">Live setting</div>
            <div className="split-value">
              {running ? `${Math.round((1 - split) * 100)}% get 8 min · ${Math.round(split * 100)}% get 12 min` : split === 1 ? 'Every web claim gets 12 min' : 'Every web claim gets 8 min'}
            </div>
            <div className="tile-note">
              config/flags.webHoldSplit = {split}
              {updated ? ` · changed ${new Date(updated).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}
              {live.flags?.updatedBy ? ` by ${live.flags.updatedBy}` : ''}
            </div>
          </div>
          <div className="split-control">
            <label htmlFor="split">Share of web claims that get 12 minutes: <b>{Math.round(draft * 100)}%</b></label>
            <input
              id="split"
              type="range"
              min={0}
              max={100}
              step={10}
              value={Math.round(draft * 100)}
              disabled={saving}
              onChange={(e) => setDraft(Number(e.target.value) / 100)}
            />
            <div className="split-scale"><span>All 8 min</span><span>50/50</span><span>All 12 min</span></div>
            <button className="btn" disabled={saving || draft === split} onClick={() => save(draft)}>
              {saving ? 'Saving…' : 'Apply split'}
            </button>
          </div>
        </div>
        {error ? <p className="error">Could not save: {error}</p> : null}
      </div>

      <div className="card">
        <h2>Results so far</h2>
        <table>
          <thead>
            <tr><th>Measure</th><th className="num">A: 8 min</th><th className="num">B: 12 min</th></tr>
          </thead>
          <tbody>
            <tr><td>Web claims</td><td className="num">{a.claims}</td><td className="num">{b.claims}</td></tr>
            <tr className="strong"><td>Picked up</td><td className="num">{a.picked} ({pct(a.picked, a.claims)})</td><td className="num">{b.picked} ({pct(b.picked, b.claims)})</td></tr>
            <tr><td>Expired</td><td className="num">{a.expired}</td><td className="num">{b.expired}</td></tr>
            <tr><td>Released</td><td className="num">{a.released}</td><td className="num">{b.released}</td></tr>
            <tr><td>Picked up after minute 8</td><td className="num">–</td><td className="num">{b.late}</td></tr>
            <tr><td>Plate-minutes lost to expired holds</td><td className="num">{a.lostMinutes}</td><td className="num">{b.lostMinutes}</td></tr>
          </tbody>
        </table>
        <p className="foot">Each web claim stores its variant (holdVariant) when it is made, so changing the split only affects new claims.</p>
      </div>
    </section>
  );
}
