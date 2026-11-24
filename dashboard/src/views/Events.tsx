import { useState } from 'react';
import { dateLabel, ms, mins, pct, postLabel, type Live, type Post } from '../data';
import { EventDetail } from './EventDetail';
import { Tile } from './Funnel';

function collected(p: Post): { text: string; plates: number | null } {
  if (p.status === 'active') return { text: 'live', plates: null };
  if (p.platesThrownOut == null) return { text: 'no wrap-up yet', plates: null };
  return { text: pct(p.platesStart - p.platesThrownOut, p.platesStart), plates: p.platesStart - p.platesThrownOut };
}

const closeLabel: Record<string, string> = {
  food_gone: 'Food finished (organizer closed)',
  no_plates_left: 'Food finished (all claimed)',
  food_safety_4h: '4-hour limit',
};

export function Events({ live }: { live: Live }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const posts = [...live.posts].sort((a, b) => (ms(b.createdAt) ?? 0) - (ms(a.createdAt) ?? 0));
  const wrapped = posts.filter((p) => p.status === 'closed' && p.platesThrownOut != null);
  const platesWrapped = wrapped.reduce((n, p) => n + p.platesStart, 0);
  const thrown = wrapped.reduce((n, p) => n + (p.platesThrownOut ?? 0), 0);
  const closeTimes = posts.map((p) => (ms(p.closedAt) != null && ms(p.createdAt) != null ? ms(p.closedAt)! - ms(p.createdAt)! : null)).filter((x): x is number => x != null);
  const avgClose = closeTimes.length ? closeTimes.reduce((a, b) => a + b, 0) / closeTimes.length : null;
  const totalPlates = posts.reduce((n, p) => n + p.platesStart, 0);
  const totalPickups = posts.reduce((n, p) => n + (p.pickups ?? 0), 0);
  const openPost = openId ? posts.find((p) => p.id === openId) ?? null : null;

  return (
    <section>
      <div className="tiles">
        <Tile label="Events" value={String(posts.length)} note={`${posts.filter((p) => p.status === 'active').length} live now`} />
        <Tile label="Plates posted" value={String(totalPlates)} note={`${totalPickups} confirmed pickups`} />
        <Tile label="Food collected" value={pct(platesWrapped - thrown, platesWrapped)} note={`${thrown} of ${platesWrapped} plates thrown out`} />
        <Tile label="Avg post to close" value={mins(avgClose)} note={`${closeTimes.length} closed posts`} />
      </div>
      <div className="card">
        <h2>Food saved per event</h2>
        <table>
          <thead>
            <tr>
              <th>Date</th><th>Event</th><th className="num">Plates</th><th className="num">Pickups</th>
              <th className="num">Thrown out</th><th className="num">Collected</th><th className="num">Post to close</th><th>Closed by</th>
            </tr>
          </thead>
          <tbody>
            {posts.map((p) => {
              const c = collected(p);
              const close = ms(p.closedAt) != null && ms(p.createdAt) != null ? ms(p.closedAt)! - ms(p.createdAt)! : null;
              return (
                <tr key={p.id}>
                  <td>{dateLabel(p.createdAt)}</td>
                  <td>
                    <button className="row-link" onClick={() => setOpenId(p.id)} title="Show photo and details">
                      {postLabel(p)}
                    </button>
                  </td>
                  <td className="num">{p.platesStart}</td>
                  <td className="num">{p.pickups ?? 0}</td>
                  <td className="num">{p.platesThrownOut ?? '–'}</td>
                  <td className="num">{c.text === 'live' ? <span className="pill live">live</span> : c.text}</td>
                  <td className="num">{mins(close)}</td>
                  <td className="muted">{p.status === 'active' ? '–' : closeLabel[p.closeReason ?? ''] ?? p.closeReason ?? '–'}</td>
                </tr>
              );
            })}
            {posts.length === 0 ? <tr><td colSpan={8} className="muted">No posts yet.</td></tr> : null}
          </tbody>
          {posts.length ? (
            <tfoot>
              <tr>
                <td>Total</td><td /><td className="num">{totalPlates}</td><td className="num">{totalPickups}</td>
                <td className="num">{thrown}</td><td className="num">{pct(platesWrapped - thrown, platesWrapped)}</td>
                <td className="num">avg {mins(avgClose)}</td><td />
              </tr>
            </tfoot>
          ) : null}
        </table>
        <p className="foot">Click an event to see its photo and details. Collected = (plates − thrown out) / plates, from the organizer's wrap-up screen. Post to close = time from posting until the post closed.</p>
      </div>
      {openPost ? <EventDetail post={openPost} live={live} onClose={() => setOpenId(null)} /> : null}
    </section>
  );
}
