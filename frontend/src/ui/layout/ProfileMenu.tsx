import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import type { AppNotification, NotificationList } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { Icon } from '@/ui/components/Icon';
import { Avatar, markRead, UnreadBadge, WHEN } from '@/ui/components/Notifications';

const RECENT = 5;

/**
 * Your profile picture (top right), with the unread notification count on it. Hovering with a mouse, or tapping on a
 * touch screen, opens a small window: your user name, preferred name and user ID, your recent unread notifications,
 * and links to Notification History, Friends and Account settings, plus Sign out (the only other place to sign out is
 * Account settings: the owner removed the Home page button, 2026-12-19, as too easy to hit by accident). Checks for new notifications every 30 seconds.
 */
export function ProfileMenu() {
  const { me, signOut } = useAuth();
  const q = useQuery<NotificationList>(me ? '/api/notifications?limit=20' : null, { pollMs: 30_000 });
  const m = useMutation();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const closing = useRef<number | undefined>(undefined);
  const lastPointer = useRef('');
  const panelId = useId();
  const unread = q.data?.unread ?? 0;
  const recent = (q.data?.items ?? []).filter((n) => !n.read).slice(0, RECENT);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  useEffect(() => () => window.clearTimeout(closing.current), []);
  if (!me) return null;

  // Hover opens it for a mouse; touch and keyboard use the button (tap / Enter) instead.
  const hoverIn = (e: React.PointerEvent) => { if (e.pointerType === 'mouse') { window.clearTimeout(closing.current); setOpen(true); } };
  const hoverOut = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') closing.current = window.setTimeout(() => setOpen(false), 250);
  };
  const go = (to: string) => { setOpen(false); nav(to); };
  const openOne = (n: AppNotification) => { void m.run(() => markRead(n.id)); if (n.link) go(n.link); };
  const name = me.username ?? me.email;

  return (
    <div ref={box} className="relative" onPointerEnter={hoverIn} onPointerLeave={hoverOut}>
      <button ref={button} type="button" className="relative flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
        aria-haspopup="true" aria-expanded={open} aria-controls={panelId}
        aria-label={`Profile and notifications${unread ? `, ${unread} unread` : ''}`}
        onPointerDown={(e) => { lastPointer.current = e.pointerType; }}
        // A mouse already opened it by hovering, so a click keeps it open; a tap or Enter toggles it.
        onClick={(e) => { if (e.detail > 0 && lastPointer.current === 'mouse') setOpen(true); else setOpen((o) => !o); }}>
        <Avatar me={me} size={36} />
        <UnreadBadge count={unread} />
      </button>
      {open && (
        <div id={panelId} role="region" aria-label="Profile and notifications"
          className="card fixed inset-x-2 top-14 z-40 p-2 text-ink shadow-lg md:absolute md:inset-x-auto md:top-auto md:right-0 md:mt-1 md:w-80">
          <div className="flex items-center gap-3 border-b border-rule px-2 pt-1 pb-3">
            <Avatar me={me} size={48} />
            <div className="min-w-0">
              <p className="truncate font-bold">{name}</p>
              {me.display_name && me.display_name !== me.username && <p className="truncate text-sm">{me.display_name}</p>}
              <p className="text-xs text-ink-soft">User ID #{me.id}</p>
            </div>
            {/* Account settings is just a gear in the top-right corner of this menu. */}
            <Link to="/account" onClick={() => setOpen(false)} aria-label="Account settings" title="Account settings"
              className="-mr-2 ml-auto flex h-11 w-11 shrink-0 items-center justify-center self-start rounded-lg text-ink-soft hover:bg-paper-2 hover:text-ink">
              <Icon name="cog" size={20} />
            </Link>
          </div>
          <div className="flex items-center justify-between px-2 pt-2">
            <p className="label">Unread notifications</p>
            {unread > 0 && (
              <button type="button" className="min-h-[44px] px-1 text-sm font-semibold text-accent" onClick={() => void m.run(() => post('/api/notifications/read-all'))}>
                Mark all read
              </button>
            )}
          </div>
          {!recent.length ? <p className="px-2 py-2 text-sm text-ink-soft">You're all caught up.</p> : (
            <ul className="max-h-[50vh] divide-y divide-rule overflow-y-auto">
              {recent.map((n) => (
                <li key={n.id}>
                  <button type="button" className="min-h-[44px] w-full rounded-lg px-2 py-1 text-left hover:bg-paper-2" onClick={() => openOne(n)}>
                    <span className="block text-sm">{n.text}</span>
                    <span className="block text-xs text-ink-soft">{[n.campaign_name, WHEN.format(new Date(n.created_at))].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {unread > recent.length && <p className="px-2 text-xs text-ink-soft">and {unread - recent.length} more</p>}
          <div className="mt-1 flex flex-col border-t border-rule pt-1">
            <Link to="/notifications" onClick={() => setOpen(false)} className="flex min-h-[44px] items-center gap-2 rounded-lg px-2 font-semibold hover:bg-paper-2">
              <Icon name="bell" size={18} /> Notification History
            </Link>
            <Link to="/account/friends" onClick={() => setOpen(false)} className="flex min-h-[44px] items-center gap-2 rounded-lg px-2 hover:bg-paper-2">
              <Icon name="users" size={18} /> Friends
            </Link>
            <button type="button" onClick={() => { setOpen(false); void signOut(); }} className="flex min-h-[44px] items-center gap-2 rounded-lg px-2 text-left hover:bg-paper-2">
              <Icon name="back" size={18} /> Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
