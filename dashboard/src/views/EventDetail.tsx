import { useEffect, useRef } from 'react';
import { buildingName, claimSource, mins, ms, pct, postLabel, secs, type Claim, type Live, type Post } from '../data';

const closeLabel: Record<string, string> = {
  food_gone: 'Food finished (organizer closed)',
  no_plates_left: 'Food finished (all claimed)',
  food_safety_4h: '4-hour limit',
};

const statusLabel: Record<Claim['status'], string> = {
  picked_up: 'Picked up',
  released: 'Released',
  expired: 'Expired',
  active: 'On hold',
};

const TZ = 'America/New_York';
const when = (t: number | null) =>
  t == null ? '–' : new Date(t).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const clock = (t: number | null) =>
  t == null ? '–' : new Date(t).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', second: '2-digit' });

/** Count from the event log when it has rows for this post, otherwise from the counts stored on the post. */
const pick = (logged: number, stored: unknown) => (logged > 0 ? logged : typeof stored === 'number' ? stored : null);
const n = (v: number | null | undefined) => (v == null ? '–' : String(v));

export function EventDetail({ post: p, live, onClose }: { post: Post; live: Live; onClose: () => void }) {
  const closeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const claims = live.claims.filter((c) => c.postId === p.id).sort((a, b) => (ms(a.createdAt) ?? 0) - (ms(b.createdAt) ?? 0));
  const log = live.events.filter((e) => e.postId === p.id);
  const logged = (type: string) => log.filter((e) => e.type === type);
  const counts = p.sheetCounts ?? {};

  const org = live.users.get(p.organizerId ?? "");
  const orgName = org?.displayName || p.organization || org?.email || '–';
  const place = [p.buildingName || buildingName(p.building), p.room].filter(Boolean).join(' ');
  const created = ms(p.createdAt);
  const closed = ms(p.closedAt);
  const served = ms(p.servedAt);
  const fromReminder = p.fromReminder ?? Boolean(p.scheduleId);

  const picked = claims.filter((c) => c.status === 'picked_up');
  const toPickup = picked.map((c) => (ms(c.resolvedAt) ?? 0) - (ms(c.createdAt) ?? 0)).filter((x) => x > 0);
  const avgPickup = toPickup.length ? toPickup.reduce((a, b) => a + b, 0) / toPickup.length : null;
  const bySource = (s: 'app' | 'web') => claims.filter((c) => claimSource(c) === s);
  const app = bySource('app');
  const web = bySource('web');
  const status = (list: Claim[], s: Claim['status']) => list.filter((c) => c.status === s).length;

  const alerts = pick(logged('alert_sent').length, counts.appAlertsSent ?? p.alertsSent);
  const opens = pick(logged('link_opened').length, counts.linkOpens);
  const devices = pick(new Set(logged('link_opened').map((e) => e.userId)).size, counts.linkUniqueDevices);
  const soldOut = pick(logged('claim_sold_out').length, counts.claimSoldOutTaps);
  const conflicts = pick(logged('claim_conflict').length, counts.claimConflicts);
  const edits = pick(logged('count_edited').length, p.countEdits);
  const realerts = logged('renotify_sent').length;
  const getApp = logged('get_app_tapped').length;
  const collected = p.platesThrownOut != null ? pct(p.platesStart - p.platesThrownOut, p.platesStart) : '–';

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="event-detail-title">
        <button ref={closeBtn} className="sheet-close" onClick={onClose} aria-label="Close">×</button>

        {p.photoUrl ? (
          <a href={p.photoUrl} target="_blank" rel="noreferrer" className="sheet-photo">
            <img src={p.photoUrl} alt={`Leftover food: ${p.food ?? 'free food'}`} />
          </a>
        ) : (
          <div className="sheet-photo empty muted">No photo</div>
        )}

        <div className="sheet-body">
          <div className="sheet-head">
            <h2 id="event-detail-title">{postLabel(p)}</h2>
            <p className="muted">
              {[p.eventName, orgName].filter(Boolean).join(' · ')}
              {p.status === 'active' ? <> · <span className="pill live">live</span></> : null}
            </p>
            {p.tags?.length ? <p>{p.tags.map((t) => <span key={t} className="pill tag">{t}</span>)}</p> : null}
          </div>

          <div className="facts">
            <Fact label="Place" value={place || '–'} />
            <Fact label="Food served" value={when(served)} />
            <Fact label="Posted" value={when(created)} note={p.postTimeMs != null ? `took ${secs(p.postTimeMs)}` : undefined} />
            <Fact label="Closed" value={p.status === 'active' ? 'still open' : clock(closed)} note={closeLabel[p.closeReason ?? ''] ?? p.closeReason ?? undefined} />
            <Fact label="Post to close" value={mins(created != null && closed != null ? closed - created : null)} />
            <Fact label="Posted from reminder" value={fromReminder ? 'Yes' : 'No, posted manually'} />
          </div>

          <h3>Food</h3>
          <div className="facts">
            <Fact label="Plates posted" value={String(p.platesStart)} note={p.firstEstimate != null ? `first estimate ${p.firstEstimate}` : undefined} />
            <Fact label="Pickups" value={n(p.pickups ?? picked.length)} note={p.walkIns != null ? `+ ${p.walkIns} walk-ins` : undefined} />
            <Fact label="Thrown out" value={n(p.platesThrownOut)} />
            <Fact label="Collected" value={collected} />
            <Fact label="Count edits" value={n(edits)} />
            <Fact label="Avg claim to pickup" value={mins(avgPickup)} />
          </div>

          <h3>Reach and claims</h3>
          <table className="compact">
            <thead>
              <tr><th /><th className="num">App (push)</th><th className="num">GroupMe link (web)</th><th className="num">Total</th></tr>
            </thead>
            <tbody>
              <tr><td>Reached</td><td className="num">{n(alerts)} alerts</td><td className="num">{n(devices)} devices{opens != null ? <small>{opens} opens</small> : null}</td><td /></tr>
              <tr><td>Claims</td><td className="num">{app.length}</td><td className="num">{web.length}</td><td className="num">{claims.length}</td></tr>
              <tr><td>Picked up</td><td className="num">{status(app, 'picked_up')}</td><td className="num">{status(web, 'picked_up')}</td><td className="num">{picked.length}</td></tr>
              <tr><td>Released</td><td className="num">{status(app, 'released')}</td><td className="num">{status(web, 'released')}</td><td className="num">{status(claims, 'released')}</td></tr>
              <tr><td>Expired</td><td className="num">{status(app, 'expired')}</td><td className="num">{status(web, 'expired')}</td><td className="num">{status(claims, 'expired')}</td></tr>
            </tbody>
          </table>
          <p className="foot">
            {[
              soldOut != null ? `${soldOut} claim taps after plates hit 0` : null,
              conflicts ? `${conflicts} last-plate conflict${conflicts === 1 ? '' : 's'}` : null,
              realerts ? `${realerts} re-alerts sent` : null,
              getApp ? `${getApp} "Get Plateful" taps` : null,
            ].filter(Boolean).join(' · ')}
          </p>

          {p.groupmePost?.text ? (
            <>
              <h3>GroupMe post</h3>
              <blockquote className="quote">{p.groupmePost.text}<small>{p.groupmePost.group ?? 'GroupMe'}</small></blockquote>
            </>
          ) : null}

          <h3>Claims ({claims.length})</h3>
          <table className="compact">
            <thead>
              <tr><th>Claimed</th><th>Channel</th><th className="num">Hold</th><th>Outcome</th><th className="num">After</th></tr>
            </thead>
            <tbody>
              {claims.map((c) => {
                const took = ms(c.resolvedAt) != null && ms(c.createdAt) != null ? ms(c.resolvedAt)! - ms(c.createdAt)! : null;
                return (
                  <tr key={c.id}>
                    <td>{clock(ms(c.createdAt))}</td>
                    <td>{claimSource(c) === 'web' ? 'GroupMe link' : 'App'}</td>
                    <td className="num">{c.holdMinutes ?? '–'} min</td>
                    <td><span className={`pill st-${c.status}`}>{statusLabel[c.status]}</span></td>
                    <td className="num">{c.status === 'active' ? '–' : mins(took)}</td>
                  </tr>
                );
              })}
              {claims.length === 0 ? <tr><td colSpan={5} className="muted">No claims.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Fact({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="fact">
      <div className="fact-label">{label}</div>
      <div className="fact-value">{value}</div>
      {note ? <div className="fact-note">{note}</div> : null}
    </div>
  );
}
