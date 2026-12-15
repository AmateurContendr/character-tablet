import { useState } from 'react';
import { Link } from 'react-router-dom';
import { del, post, useMutation, useQuery } from '@/api/client';
import type { CampaignInvite, FriendLists, Member, Player } from '@/api/types';
import { ErrorText, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/**
 * The Campaign page's way to bring people in (the owner's choice: no direct "Give access"; only Add a player or
 * Add a DM, as an invite the person accepts). Invite a friend from your friends list, or make an invite link to
 * copy or have emailed. Below it, the invites still open, which the DM can cancel.
 */
export function CampaignInvites({ cid, members, players }: { cid: number; members: Member[]; players: Player[] }) {
  const [role, setRole] = useState<'player' | 'dm'>('player');
  const [pc, setPc] = useState(''); // '' = they choose a free character
  const [friend, setFriend] = useState('');
  const [email, setEmail] = useState('');
  const [made, setMade] = useState<{ link: string; emailed: string | null; delivery: string | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const friends = useQuery<FriendLists>('/api/friends').data?.friends ?? [];
  const invites = useQuery<CampaignInvite[]>(`/api/campaigns/${cid}/invites`);
  const m = useMutation();
  const taken = new Set(members.filter((x) => x.player_id).map((x) => x.player_id));
  const free = players.filter((p) => !taken.has(p.id));
  const inCampaign = new Set(members.map((x) => x.user_id));
  const invitable = friends.filter((f) => !inCampaign.has(f.user_id));
  const access = role === 'dm' ? { role: 'dm' } : { role: 'player', player_id: pc ? Number(pc) : null };
  const accessText = role === 'dm' ? 'as a DM' : pc ? `as the player of ${players.find((p) => String(p.id) === pc)?.name}` : 'as a player who picks a free character';

  async function copy(link: string) {
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); }
  }
  function makeLink(withEmail: boolean) {
    setMade(null); setCopied(false);
    void m.run(() => post<CampaignInvite & { link: string; delivery: string | null }>(`/api/campaigns/${cid}/invites/link`, { ...access, email: withEmail ? email.trim() : null }))
      .then((r) => {
        if (!r) return;
        setMade({ link: r.link, emailed: r.email, delivery: r.delivery });
        if (withEmail) setEmail(''); else void copy(r.link);
      });
  }

  return (
    <>
      <Section title="Add people">
        <div role="radiogroup" aria-label="What to add" className="flex flex-wrap gap-2">
          {(['player', 'dm'] as const).map((r) => (
            <button key={r} type="button" role="radio" aria-checked={role === r} className={`btn ${role === r ? 'btn-primary' : ''}`}
              onClick={() => { setRole(r); setMade(null); }}>
              <Icon name={r === 'dm' ? 'shield' : 'users'} size={18} /> {r === 'dm' ? 'Add a DM' : 'Add a player'}
            </button>
          ))}
        </div>
        {role === 'player' && (
          <div className="mt-3 max-w-sm">
            <label className="label" htmlFor="invite-pc">Character</label>
            <select id="invite-pc" className="field mt-1" value={pc} onChange={(e) => { setPc(e.target.value); setMade(null); }}>
              <option value="">They choose a free character</option>
              {free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {!free.length && <p className="mt-1 text-sm text-bad">Every character already has a player. Add a character first.</p>}
          </div>
        )}
        <p className="mt-2 text-sm text-ink-soft">They join {accessText} once they accept.</p>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <form className="space-y-2" onSubmit={(e) => {
            e.preventDefault();
            void m.run(() => post(`/api/campaigns/${cid}/invites/friend`, { ...access, user_id: Number(friend) })).then((r) => { if (r) setFriend(''); });
          }}>
            <h3 className="font-bold">From your friends</h3>
            {!friends.length ? (
              <p className="text-sm text-ink-soft">No friends yet. Add them in <Link className="underline" to="/account/friends">Account settings › Friends</Link>.</p>
            ) : (
              <>
                <label className="label" htmlFor="invite-friend">Friend</label>
                <select id="invite-friend" className="field" value={friend} onChange={(e) => setFriend(e.target.value)}>
                  <option value="">Choose…</option>
                  {invitable.map((f) => <option key={f.user_id} value={f.user_id}>{f.username}{f.display_name && f.display_name !== f.username ? ` (${f.display_name})` : ''}</option>)}
                </select>
                <button className="btn btn-primary" disabled={m.busy || !friend || (role === 'player' && !free.length)}>Send invite</button>
                <p className="text-sm text-ink-soft">They get a notification and accept it under Account settings › Friends.</p>
              </>
            )}
          </form>
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); makeLink(true); }}>
            <h3 className="font-bold">By invite link</h3>
            <label className="label" htmlFor="invite-email">Email address (optional)</label>
            <input id="invite-email" type="email" autoCapitalize="none" spellCheck={false} className="field" value={email}
              onChange={(e) => setEmail(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-primary" disabled={m.busy || !email.trim() || (role === 'player' && !free.length)}>Email the link</button>
              <button type="button" className="btn" disabled={m.busy || (role === 'player' && !free.length)} onClick={() => makeLink(false)}>
                <Icon name="copy" size={18} /> Copy a link
              </button>
            </div>
            <p className="text-sm text-ink-soft">Anyone who opens the link can use it once, within 14 days. They sign in, or create an account, then join.</p>
          </form>
        </div>
        {made && (
          <div className="mt-3 space-y-2 rounded-lg bg-paper-2 p-3" role="status">
            <p className="text-sm font-semibold">
              {made.emailed
                ? made.delivery === 'console' ? `No email server is set up, so the email to ${made.emailed} is in the Back end window. Here is the link too:` : `Invite emailed to ${made.emailed}. Here is the link too:`
                : copied ? 'Link copied. Send it to them however you like:' : 'Copy this link and send it to them:'}
            </p>
            <div className="flex gap-2">
              <input readOnly aria-label="Invite link" className="field flex-1 font-mono text-xs" value={made.link} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn" onClick={() => void copy(made.link)}><Icon name="copy" size={18} /> {copied ? 'Copied' : 'Copy'}</button>
            </div>
            <p className="text-xs text-ink-soft">The link is shown only now. Lost it? Cancel it below and make a new one.</p>
          </div>
        )}
        <ErrorText>{m.error}</ErrorText>
      </Section>
      <Section title="Open invites">
        {!invites.data?.length ? <p className="text-ink-soft">No invites waiting.</p> : (
          <ul className="divide-y divide-rule" aria-label="Open invites">
            {invites.data.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold">
                    {i.kind === 'friend' ? i.invitee?.username : i.email ? `Link emailed to ${i.email}` : 'Invite link'}
                  </p>
                  <p className="truncate text-sm text-ink-soft">
                    {i.kind === 'friend' ? 'Friend invite' : 'Link'} · {i.access} · expires {DATE.format(new Date(i.expires_at))}
                  </p>
                </div>
                <button type="button" className="btn btn-ghost text-sm" disabled={m.busy} aria-label={`Cancel invite ${i.id}`}
                  onClick={() => void m.run(() => del(`/api/campaigns/${cid}/invites/${i.id}`))}>Cancel</button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
