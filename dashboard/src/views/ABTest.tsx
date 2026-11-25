import type { Firestore } from 'firebase/firestore';
import { ms, pct, type Claim, type Live } from '../data';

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

// The A/B test has ended (every claim now holds 12 minutes), so this tab only reports its results.
export function ABTest({ live }: { live: Live; db?: Firestore; email?: string }) {
  const web = live.claims.filter((c) => c.source === 'web');
  const a = variantStats(web.filter((c) => c.holdVariant === 'web_A_8'));
  const b = variantStats(web.filter((c) => c.holdVariant === 'web_B_12'));

  return (
    <section>
      <div className="card">
        <h2>Web hold time A/B (ended)</h2>
        <p className="muted">
          Web claims from the GroupMe link got 8 minutes (A) or 12 minutes (B). The test ended at 12: every claim, app and web, now gets 12
          minutes, so the old split setting (config/flags.webHoldSplit) no longer changes anything.
        </p>
      </div>
      <div className="card">
        <h2>Results</h2>
        <table>
          <thead>
            <tr><th>Measure</th><th className="num">A: 8 min</th><th className="num">B: 12 min</th></tr>
          </thead>
          <tbody>
            <tr><td>Web claims</td><td className="num">{a.claims}</td><td className="num">{b.claims}</td></tr>
            <tr className="strong">
              <td>Picked up</td>
              <td className="num">{a.picked} ({pct(a.picked, a.claims)})</td>
              <td className="num">{b.picked} ({pct(b.picked, b.claims)})</td>
            </tr>
            <tr><td>Expired</td><td className="num">{a.expired}</td><td className="num">{b.expired}</td></tr>
            <tr><td>Released</td><td className="num">{a.released}</td><td className="num">{b.released}</td></tr>
            <tr><td>Picked up after minute 8</td><td className="num">–</td><td className="num">{b.late}</td></tr>
            <tr><td>Plate-minutes lost to expired holds</td><td className="num">{a.lostMinutes}</td><td className="num">{b.lostMinutes}</td></tr>
          </tbody>
        </table>
        <p className="foot">Claims made since the test ended are stored as app_12 or web_12 and are not counted here.</p>
      </div>
    </section>
  );
}
