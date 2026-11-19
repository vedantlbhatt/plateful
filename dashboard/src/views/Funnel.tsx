import { avg, claimSource, countBy, mins, pct, ms, type Live } from '../data';

type Channel = 'app' | 'web';

function channelStats(live: Live, ch: Channel) {
  const claims = live.claims.filter((c) => claimSource(c) === ch);
  const by = countBy(claims, (c) => c.status);
  let reached: number;
  let reachedNote: string;
  if (ch === 'app') {
    const alerts = live.events.filter((e) => e.type === 'alert_sent').length;
    const re = live.events.filter((e) => e.type === 'renotify_sent').length;
    // Reach is first alerts only; re-alerts go to students who were already counted as reached.
    reached = alerts;
    reachedNote = `alerts sent · ${re} re-alerts after a release`;
  } else {
    const opens = live.events.filter((e) => e.type === 'link_opened');
    reached = new Set(opens.map((e) => e.userId)).size;
    reachedNote = `${opens.length} link opens`;
  }
  const pickups = claims.filter((c) => c.status === 'picked_up');
  const toPickup = pickups.map((c) => (ms(c.resolvedAt) ?? 0) - (ms(c.createdAt) ?? 0)).filter((x) => x > 0);
  return {
    reached,
    reachedNote,
    claims: claims.length,
    released: by.get('released') ?? 0,
    expired: by.get('expired') ?? 0,
    pickups: pickups.length,
    active: by.get('active') ?? 0,
    avgToPickup: avg(toPickup),
  };
}

const STAGES = [
  ['reached', 'Reached'],
  ['claims', 'Claims'],
  ['released', 'Released'],
  ['expired', 'Expired'],
  ['pickups', 'Picked up'],
] as const;

export function Funnel({ live }: { live: Live }) {
  const app = channelStats(live, 'app');
  const web = channelStats(live, 'web');
  const totalClaims = app.claims + web.claims;
  const totalPickups = app.pickups + web.pickups;
  const soldOut = live.events.filter((e) => e.type === 'claim_sold_out').length;
  const conflicts = live.events.filter((e) => e.type === 'claim_conflict').length;
  const max = Math.max(app.reached, web.reached, 1);

  return (
    <section>
      <div className="tiles">
        <Tile label="Claims" value={String(totalClaims)} note={`${app.claims} app · ${web.claims} web`} />
        <Tile label="Pickup rate" value={pct(totalPickups, totalClaims)} note={`${totalPickups} picked up`} />
        <Tile label="Sold-out taps" value={String(soldOut)} note="tapped claim at 0 plates" />
        <Tile label="Last-plate conflicts" value={String(conflicts)} note="lost a race for the last plate" />
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Funnel by channel</h2>
          <div className="legend" aria-label="Legend">
            <span><i className="sw app" /> App (push)</span>
            <span><i className="sw web" /> GroupMe link (web)</span>
          </div>
        </div>
        <div className="funnel" role="img" aria-label="Funnel bars for app and web; exact numbers in the table below">
          {STAGES.map(([key, label]) => (
            <div className="funnel-row" key={key}>
              <div className="funnel-label">{label}</div>
              <div className="funnel-bars">
                {(['app', 'web'] as const).map((ch) => {
                  const s = ch === 'app' ? app : web;
                  const v = s[key];
                  return (
                    <div className="bar-line" key={ch}>
                      <div
                        className={`bar ${ch}`}
                        style={{ width: `${Math.max((v / max) * 100, v > 0 ? 0.6 : 0)}%` }}
                        title={`${ch === 'app' ? 'App' : 'Web'} · ${label}: ${v}${key !== 'reached' ? ` (${pct(v, s.reached)} of reached)` : ''}`}
                      />
                      <span className="bar-value">{v}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Numbers</h2>
        <table>
          <thead>
            <tr><th>Measure</th><th className="num">App (push)</th><th className="num">GroupMe link (web)</th><th className="num">Total</th></tr>
          </thead>
          <tbody>
            <tr><td>Reached</td><td className="num">{app.reached}<small>{app.reachedNote}</small></td><td className="num">{web.reached} devices<small>{web.reachedNote}</small></td><td className="num">–</td></tr>
            <tr><td>Claims</td><td className="num">{app.claims}</td><td className="num">{web.claims}</td><td className="num">{totalClaims}</td></tr>
            <tr><td>Claim rate</td><td className="num">{pct(app.claims, app.reached)}<small>of alerts</small></td><td className="num">{pct(web.claims, web.reached)}<small>of devices</small></td><td className="num">–</td></tr>
            <tr><td>Released</td><td className="num">{app.released}</td><td className="num">{web.released}</td><td className="num">{app.released + web.released}</td></tr>
            <tr><td>Expired</td><td className="num">{app.expired}</td><td className="num">{web.expired}</td><td className="num">{app.expired + web.expired}</td></tr>
            <tr><td>Holds still active</td><td className="num">{app.active}</td><td className="num">{web.active}</td><td className="num">{app.active + web.active}</td></tr>
            <tr><td>Picked up</td><td className="num">{app.pickups}</td><td className="num">{web.pickups}</td><td className="num">{totalPickups}</td></tr>
            <tr className="strong"><td>Pickup rate</td><td className="num">{pct(app.pickups, app.claims)}</td><td className="num">{pct(web.pickups, web.claims)}</td><td className="num">{pct(totalPickups, totalClaims)}</td></tr>
            <tr><td>Avg time to pickup</td><td className="num">{mins(app.avgToPickup)}</td><td className="num">{mins(web.avgToPickup)}</td><td className="num">–</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {note ? <div className="tile-note">{note}</div> : null}
    </div>
  );
}
