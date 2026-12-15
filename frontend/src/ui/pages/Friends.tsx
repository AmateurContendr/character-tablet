import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { del, post, useMutation, useQuery } from '@/api/client';
import type { FriendLists, FriendRow, InvitePreview } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { Avatar } from '@/ui/components/Notifications';

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** A friend's initials (only your own picture is shown anywhere). */
function FriendFace({ f }: { f: Pick<FriendRow, 'username' | 'display_name'> }) {
  return <Avatar me={{ avatar: null, username: f.username, display_name: f.display_name, email: f.username ?? '?' }} size={40} />;
}

function Name({ f }: { f: FriendRow }) {
  return (
    <div className="min-w-0 flex-1">
      <p className="truncate font-semibold">{f.username}</p>
      <p className="truncate text-sm text-ink-soft">
        {f.display_name && f.display_name !== f.username && <>{f.display_name} · </>}ID #{f.user_id}
      </p>
    </div>
  );
}

/**
 * The accept / decline part of a campaign invite. A player invite with no character asks which free character
 * they'll play first. `onAccept` gets the chosen character (or null).
 */
export function InviteChoice({ invite, busy, onAccept, onDecline }: {
  invite: InvitePreview; busy: boolean; onAccept: (playerId: number | null) => void; onDecline?: () => void;
}) {
  const [pick, setPick] = useState('');
  const noneFree = invite.choose_character && invite.free_characters.length === 0;
  return (
    <div className="space-y-2">
      {invite.choose_character && (noneFree ? (
        <p className="text-sm text-bad">Every character in this campaign already has a player. Ask the DM to add one.</p>
      ) : (
        <div>
          <label className="label" htmlFor={`invite-pc-${invite.id}`}>Your character</label>
          <select id={`invite-pc-${invite.id}`} className="field mt-1" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose…</option>
            {invite.free_characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy || noneFree || (invite.choose_character && !pick)}
          onClick={() => onAccept(pick ? Number(pick) : null)}>Join {invite.campaign_name}</button>
        {onDecline && <button type="button" className="btn btn-ghost" disabled={busy} onClick={onDecline}>Decline</button>}
      </div>
    </div>
  );
}

/** The Friends tab of Account settings: campaign invites from friends, friend requests, adding a friend, and your
 * friends list. */
export function FriendsPanel() {
  const lists = useQuery<FriendLists>('/api/friends');
  const invites = useQuery<InvitePreview[]>('/api/invites');
  const { refresh } = useAuth();
  const nav = useNavigate();
  const m = useMutation();
  const [who, setWho] = useState('');
  const [sentTo, setSentTo] = useState('');
  const data = lists.data;

  return (
    <div className="space-y-3">
      {!!invites.data?.length && (
        <Section title={`Campaign invites (${invites.data.length})`}>
          <ul className="divide-y divide-rule" aria-label="Campaign invites">
            {invites.data.map((i) => (
              <li key={i.id} className="space-y-2 py-3">
                <p><strong>{i.invited_by}</strong> invited you to join <strong>{i.campaign_name}</strong> {i.access}.</p>
                <p className="text-xs text-ink-soft">Expires {DATE.format(new Date(i.expires_at))}</p>
                <InviteChoice invite={i} busy={m.busy}
                  onAccept={(pid) => void m.run(() => post<{ link: string }>(`/api/invites/${i.id}/accept`, { player_id: pid }))
                    .then(async (r) => { if (r) { await refresh(); nav(r.link); } })}
                  onDecline={() => void m.run(() => del(`/api/invites/${i.id}`))} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!!data?.incoming.length && (
        <Section title={`Friend requests (${data.incoming.length})`}>
          <ul className="divide-y divide-rule" aria-label="Friend requests">
            {data.incoming.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 py-2">
                <FriendFace f={f} />
                <Name f={f} />
                <div className="flex gap-2">
                  <button type="button" className="btn btn-primary" disabled={m.busy} onClick={() => void m.run(() => post(`/api/friends/${f.id}/accept`))}>Accept</button>
                  <button type="button" className="btn btn-ghost" disabled={m.busy} onClick={() => void m.run(() => del(`/api/friends/${f.id}`))}>Decline</button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Add a friend">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          const name = who.trim();
          void m.run(() => post<{ status: string }>('/api/friends', { who: name })).then((r) => {
            if (r) { setWho(''); setSentTo(r.status === 'accepted' ? `You and ${name} are now friends.` : `Friend request sent to ${name}.`); }
          });
        }}>
          <div className="min-w-[14rem] flex-1">
            <label className="label" htmlFor="friend-who">User name, email or user ID</label>
            <input id="friend-who" required autoCapitalize="none" spellCheck={false} className="field mt-1" value={who}
              onChange={(e) => { setWho(e.target.value); setSentTo(''); }} />
          </div>
          <button className="btn btn-primary" disabled={m.busy || !who.trim()}>Send friend request</button>
        </form>
        <p className="mt-2 text-sm text-ink-soft">They need an account already. Their user ID (like #12) is in their profile menu.</p>
        {sentTo && <p className="mt-2 text-sm font-semibold" role="status">{sentTo}</p>}
        <ErrorText>{m.error}</ErrorText>
      </Section>
      <Section title={data ? `Your friends (${data.friends.length})` : 'Your friends'}>
        {!data ? <Loading /> : !data.friends.length ? <p className="text-ink-soft">No friends yet. Send a request above.</p> : (
          <ul className="divide-y divide-rule" aria-label="Your friends">
            {data.friends.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 py-2">
                <FriendFace f={f} />
                <Name f={f} />
                <button type="button" className="btn btn-ghost text-sm" disabled={m.busy} aria-label={`Remove ${f.username} from your friends`}
                  onClick={() => { if (confirm(`Remove ${f.username} from your friends?`)) void m.run(() => del(`/api/friends/${f.id}`)); }}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {!!data?.outgoing.length && (
        <Section title="Requests you sent">
          <ul className="divide-y divide-rule" aria-label="Requests you sent">
            {data.outgoing.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 py-2">
                <FriendFace f={f} />
                <Name f={f} />
                <button type="button" className="btn btn-ghost text-sm" disabled={m.busy} aria-label={`Cancel the request to ${f.username}`}
                  onClick={() => void m.run(() => del(`/api/friends/${f.id}`))}>Cancel</button>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
