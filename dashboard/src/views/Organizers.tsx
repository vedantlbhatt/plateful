import { avg, countBy, dateLabel, ms, postLabel, secs, type Live, type Post } from '../data';
import { Tile } from './Funnel';

export function Organizers({ live }: { live: Live }) {
  const eventEdits = countBy(live.events.filter((e) => e.type === 'count_edited'), (e) => e.postId);
  const createdMeta = new Map(live.events.filter((e) => e.type === 'post_created' && e.postId).map((e) => [e.postId!, e.metadata ?? {}]));
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  // Posts restored from the Sprint 5 sheet have no organizerId, createdAt or post_created/count_edited
  // events; they carry organization, servedAt, fromReminder and countEdits on the post instead.
  const postTime = (p: Post) => num(p.postTimeMs) ?? num(createdMeta.get(p.id)?.post_time_ms);
  const fromReminder = (p: Post) => Boolean(p.scheduleId) || p.fromReminder === true || createdMeta.get(p.id)?.fromReminder === true;
  const edits = (p: Post) => eventEdits.get(p.id) ?? num(p.countEdits) ?? 0;
  const when = (p: Post) => p.createdAt ?? p.servedAt ?? null;
  const orgKey = (p: Post) => p.organizerId || (p.organization?.trim() ? `org:${p.organization.trim()}` : 'unknown');
  const who = (p: Post) => {
    const u = p.organizerId ? live.users.get(p.organizerId) : undefined;
    return u?.displayName || u?.email || p.organization?.trim() || (p.organizerId ? p.organizerId.slice(0, 8) : 'Unknown organizer');
  };

  const posts = [...live.posts].sort((a, b) => (ms(when(b)) ?? 0) - (ms(when(a)) ?? 0));
  const byOrg = new Map<string, Post[]>();
  posts.forEach((p) => byOrg.set(orgKey(p), [...(byOrg.get(orgKey(p)) ?? []), p]));
  const times = posts.map(postTime).filter((x): x is number => x != null);
  const totalEdits = posts.reduce((n, p) => n + edits(p), 0);

  return (
    <section>
      <div className="tiles">
        <Tile label="Organizers posting" value={String(byOrg.size)} note={`${posts.length} posts`} />
        <Tile label="From the reminder" value={`${posts.filter(fromReminder).length} of ${posts.length}`} note="post opened from the reminder" />
        <Tile label="Avg time to post" value={secs(avg(times))} note="screen open to posted" />
        <Tile label="Count edits" value={String(totalEdits)} note={`across ${posts.length} posts`} />
      </div>

      <div className="card">
        <h2>By organizer</h2>
        <table>
          <thead>
            <tr><th>Organizer</th><th className="num">Posts</th><th className="num">From reminder</th><th className="num">Avg time to post</th><th className="num">Count edits</th><th>Last post</th></tr>
          </thead>
          <tbody>
            {[...byOrg.entries()].map(([key, list]) => (
              <tr key={key}>
                <td>{who(list[0])}</td>
                <td className="num">{list.length}</td>
                <td className="num">{list.filter(fromReminder).length} of {list.length}</td>
                <td className="num">{secs(avg(list.map(postTime).filter((x): x is number => x != null)))}</td>
                <td className="num">{list.reduce((n, p) => n + edits(p), 0)}</td>
                <td>{dateLabel(when(list[0]))}</td>
              </tr>
            ))}
            {byOrg.size === 0 ? <tr><td colSpan={6} className="muted">No organizer activity yet.</td></tr> : null}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Every post</h2>
        <table>
          <thead>
            <tr><th>Date</th><th>Event</th><th>Organizer</th><th>From reminder</th><th className="num">Time to post</th><th className="num">Count edits</th></tr>
          </thead>
          <tbody>
            {posts.map((p) => (
              <tr key={p.id}>
                <td>{dateLabel(when(p))}</td>
                <td>{p.eventName?.trim() || postLabel(p)}</td>
                <td>{who(p)}</td>
                <td>{fromReminder(p) ? <span className="pill yes">Yes</span> : <span className="pill no">No, posted manually</span>}</td>
                <td className="num">{secs(postTime(p))}</td>
                <td className="num">{edits(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
