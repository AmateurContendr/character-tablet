import { useState } from 'react';
import { Link } from 'react-router-dom';
import { del, post, useMutation, useQuery } from '@/api/client';
import type { CampaignInvite, FriendLists, Member, Player } from '@/api/types';
import { BottomSheet } from './BottomSheet';
import { ErrorText } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** `canAddCoDm`: you are the campaign's DM. Co-DMs invite players only. */
export function CampaignInvites({ cid, members, players, canAddCoDm }: { cid: number; members: Member[]; players: Player[]; canAddCoDm: boolean }) {
  const [coDm, setCoDm] = useState(false);
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<{ id: number; link: string } | null>(null);
  const [groupCopied, setGroupCopied] = useState(false);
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
  const active = invites.data?.find(i => i.reusable);
  const personal = invites.data?.filter(i => !i.reusable) ?? [];
  const later = pc === 'later' || !free.length;
  const access = coDm ? { role: 'dm' } : { role: 'player', player_id: later || !pc ? null : Number(pc), assign_later: later };
  async function makeGroup() {
    if (active && !confirm('Reset the campaign link? The old link will stop working.')) return;
    const result = await m.run(() => post<{ id: number; link: string }>(`/api/campaigns/${cid}/invites/link`, { role: 'player', reusable: true }));
    if (result) { setGroup(result); setGroupCopied(false); }
  }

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
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="btn btn-primary" onClick={() => {
          setPc(''); setCoDm(false); setFriend(''); setEmail(''); setMade(null); m.clearError(); setOpen(true);
        }}><Icon name="users" size={18} /> Add player</button>
        <span className="text-sm text-ink-soft">{members.length} {members.length === 1 ? 'member' : 'members'}</span>
      </div>
      <div className="mb-3 space-y-2 rounded-xl border border-rule bg-paper-2 p-3">
        <h3 className="font-semibold">Campaign invite link</h3>
        <p className="text-sm text-ink-soft">Share one link with your group. Anyone with it can sign in or create an account and join as a player. Assign characters below.</p>
        {active && group?.id === active.id && <div className="flex flex-wrap gap-2">
          <input readOnly className="field min-w-0 flex-1 text-sm" value={group.link} aria-label="Campaign invite link" onFocus={e => e.target.select()} />
          <button className="btn" onClick={async () => {
            try { await navigator.clipboard.writeText(group.link); setGroupCopied(true); }
            catch { window.prompt('Copy this campaign link', group.link); }
          }}><Icon name="copy" size={18} /> {groupCopied ? 'Copied' : 'Copy link'}</button>
        </div>}
        {active && <p className="text-sm">Expires {DATE.format(new Date(active.expires_at))}. {group?.id === active.id ? 'Copy it before leaving this page.' : 'Reset to get a new link if you lost the original.'}</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled={m.busy || !invites.data} onClick={() => void makeGroup()}>{active ? 'Reset invite link' : 'Create invite link'}</button>
          {active && <button className="btn btn-ghost" disabled={m.busy} onClick={() => {
            if (confirm('Stop new players from joining with this link?')) void m.run(() => del(`/api/campaigns/${cid}/invites/${active.id}`));
          }}>Revoke link</button>}
        </div>
      </div>
      <ErrorText>{invites.error || (!open ? m.error : '')}</ErrorText>
      <BottomSheet open={open} title="Add player" onClose={() => setOpen(false)} wide>
          {canAddCoDm && <label className="mt-3 flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={coDm} onChange={(e) => { setCoDm(e.target.checked); setMade(null); }} /> Invite as a Co-DM
          </label>}
          {!coDm && <div className="mt-3 max-w-sm">
            <label className="label" htmlFor="invite-pc">Character</label>
            <select id="invite-pc" className="field mt-1" value={free.length ? pc : 'later'} onChange={(e) => { setPc(e.target.value); setMade(null); }}>
              {free.length > 0 && <option value="">They choose a free character</option>}
              <option value="later">Assign after joining</option>
              {free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>}
        <p className="mt-2 text-sm text-ink-soft">{coDm ? 'Co-DMs see and edit everything in this campaign, and can add and remove players.'
          : canAddCoDm ? 'You can also make a player a Co-DM after they join.' : 'Only the campaign’s DM can add Co-DMs.'}</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <form className="space-y-2" onSubmit={(e) => {
            e.preventDefault();
            void m.run(() => post(`/api/campaigns/${cid}/invites/friend`, { ...access, user_id: Number(friend) })).then((r) => { if (r) setOpen(false); });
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
                <button className="btn btn-primary" disabled={m.busy || !friend}>Send invite</button>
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
              <button className="btn btn-primary" disabled={m.busy || !email.trim()}>Email the link</button>
              <button type="button" className="btn" disabled={m.busy} onClick={() => makeLink(false)}>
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
      </BottomSheet>
      {personal.length > 0 && <div className="mb-3 border-b border-rule pb-2">
        <h3 className="font-semibold">Open invites</h3>
          <ul className="divide-y divide-rule" aria-label="Open invites">
            {personal.map((i) => (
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
      </div>}
    </>
  );
}
