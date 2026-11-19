import { avg, countBy, dateLabel, ms, postLabel, secs, type Live, type Post } from '../data';
import { Tile } from './Funnel';

export function Organizers({ live }: { live: Live }) {
  const edits = countBy(live.events.filter((e) => e.type === 'count_edited'), (e) => e.postId);
  const createdMeta = new Map(live.events.filter((e) => e.type === 'post_created' && e.postId).map((e) => [e.postId!, e.metadata ?? {}]));
  const postTime = (p: Post) => p.postTimeMs ?? (createdMeta.get(p.id)?.post_time_ms as number | undefined) ?? null;
  const fromReminder = (p: Post) => Boolean(p.scheduleId) || createdMeta.get(p.id)?.fromReminder === true;
  const who = (uid: string) => live.users.get(uid)?.displayName || live.users.get(uid)?.email || uid.slice(0, 8);

  const posts = [...live.posts].sort((a, b) => (ms(b.createdAt) ?? 0) - (ms(a.createdAt) ?? 0));
  const byOrg = new Map<string, Post[]>();
  posts.forEach((p) => byOrg.set(p.organizerId, [...(byOrg.get(p.organizerId) ?? []), p]));
  const times = posts.map(postTime).filter((x): x is number => x != null);
  const totalEdits = posts.reduce((n, p) => n + (edits.get(p.id) ?? 0), 0);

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
            {[...byOrg.entries()].map(([uid, list]) => (
              <tr key={uid}>
                <td>{who(uid)}</td>
                <td className="num">{list.length}</td>
                <td className="num">{list.filter(fromReminder).length} of {list.length}</td>
                <td className="num">{secs(avg(list.map(postTime).filter((x): x is number => x != null)))}</td>
                <td className="num">{list.reduce((n, p) => n + (edits.get(p.id) ?? 0), 0)}</td>
                <td>{dateLabel(list[0].createdAt)}</td>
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
                <td>{dateLabel(p.createdAt)}</td>
                <td>{postLabel(p)}</td>
                <td>{who(p.organizerId)}</td>
                <td>{fromReminder(p) ? <span className="pill yes">Yes</span> : <span className="pill no">No, posted manually</span>}</td>
                <td className="num">{secs(postTime(p))}</td>
                <td className="num">{edits.get(p.id) ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
