import { useState } from 'react';
import { api, del, post, useMutation, useQuery } from '@/api/client';
import type { AppNotification, Me, NotificationList } from '@/api/types';
import { Icon } from '@/ui/components/Icon';
import { ErrorText, Loading } from '@/ui/components/common';

export const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Your profile picture, or your initials on the accent color when you haven't set one. */
export function Avatar({ me, size = 36 }: { me: Pick<Me, 'avatar' | 'username' | 'display_name' | 'email'>; size?: number }) {
  const style = { width: size, height: size };
  if (me.avatar) {
    return <img src={`/api/auth/me/avatar?v=${encodeURIComponent(me.avatar)}`} alt="" style={style} className="shrink-0 rounded-full object-cover" />;
  }
  const name = (me.display_name || me.username || me.email).trim();
  const initials = name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
  return (
    <span aria-hidden="true" style={{ ...style, fontSize: size * 0.4 }}
      className="flex shrink-0 items-center justify-center rounded-full bg-accent font-bold text-accent-ink">{initials}</span>
  );
}

/** The red unread count on the top right of the profile picture. */
export function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span aria-hidden="true" className="absolute -top-1.5 -right-1.5 min-w-[1.4rem] rounded-full bg-bad px-1 text-center text-xs font-bold leading-[1.4rem] text-white ring-2 ring-chrome dark:text-paper">
      {count > 99 ? '99+' : count}
    </span>
  );
}

/**
 * The full log, newest first, 50 at a time with "Show older". `base` is the list endpoint and `itemUrl` the one each
 * notification is deleted at: your own (/api/notifications), or a player's for a DM scrying. Give it key={base}.
 */
export function NotificationLog({ base, itemUrl, onOpen, emptyText, deleteLabel = 'Delete' }: {
  base: string; itemUrl: (id: number) => string; onOpen?: (n: AppNotification) => void; emptyText: string; deleteLabel?: string;
}) {
  const first = useQuery<NotificationList>(`${base}?limit=50`, { pollMs: 30_000 });
  const [older, setOlder] = useState<AppNotification[]>([]);
  const [more, setMore] = useState<boolean | null>(null);
  const [gone, setGone] = useState<Set<number>>(new Set());
  const m = useMutation();
  const head = first.data?.items ?? [];
  const items = [...head, ...older.filter((o) => !head.some((h) => h.id === o.id))].filter((n) => !gone.has(n.id));
  const hasMore = more ?? first.data?.more ?? false;
  const loadOlder = async () => {
    const last = items[items.length - 1];
    if (!last) return;
    const page = await m.run(() => api<NotificationList>(`${base}?limit=50&before=${last.id}`));
    if (page) { setOlder((o) => [...o, ...page.items]); setMore(page.more); }
  };
  if (!first.data) return first.error ? <ErrorText>{first.error}</ErrorText> : <Loading what="Loading notifications" />;
  if (!items.length) return <p className="text-ink-soft">{emptyText}</p>;
  return (
    <>
      <p className="mb-2 text-sm text-ink-soft">{first.data.total} in all{first.data.unread ? `, ${first.data.unread} unread` : ''}.</p>
      <ul className="divide-y divide-rule">
        {items.map((n) => (
          <li key={n.id} className="flex items-start gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                {!n.read && <><span className="mr-1 rounded bg-accent px-1 text-xs font-bold text-accent-ink">New</span>{' '}</>}
                {n.link && onOpen ? <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => onOpen(n)}>{n.text}</button> : n.text}
              </p>
              <p className="text-xs text-ink-soft">
                <time dateTime={n.created_at}>{WHEN.format(new Date(n.created_at))}</time>{n.campaign_name ? ` · ${n.campaign_name}` : ''}
              </p>
            </div>
            <button type="button" className="btn btn-ghost min-h-[44px] shrink-0 text-sm" disabled={m.busy} aria-label={`${deleteLabel}: ${n.text}`}
              onClick={() => void m.run(() => del(itemUrl(n.id))).then(() => setGone((g) => new Set(g).add(n.id)))}>
              <Icon name="trash" size={16} /> {deleteLabel}
            </button>
          </li>
        ))}
      </ul>
      {hasMore && <button type="button" className="btn mt-2" disabled={m.busy} onClick={() => void loadOlder()}>Show older</button>}
      <ErrorText>{m.error}</ErrorText>
    </>
  );
}

/** Mark one of your notifications read (when you open it). */
export const markRead = (id: number) => post(`/api/notifications/${id}/read`);
