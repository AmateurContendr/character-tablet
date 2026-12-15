import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { del, post, useMutation, useQuery } from '@/api/client';
import type { NotificationList } from '@/api/types';
import { Icon } from '@/ui/components/Icon';

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The bell (top right): how many unread notifications, and the log when opened. Checks every 30 seconds. */
export function NotificationBell() {
  const q = useQuery<NotificationList>('/api/notifications', { pollMs: 30_000 });
  const m = useMutation();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  // Which ones were unread when the log was opened, so they stay marked "New" while it's open.
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const data = q.data;
  const unread = data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const toggle = () => {
    if (!open && data) {
      setFresh(new Set(data.items.filter((n) => !n.read).map((n) => n.id)));
      if (unread > 0) void m.run(() => post('/api/notifications/read-all'));
    }
    setOpen((o) => !o);
  };

  return (
    <div ref={box} className="relative">
      <button ref={button} type="button" className="btn relative min-w-[44px] px-2" aria-haspopup="true" aria-expanded={open} aria-controls={panelId}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} onClick={toggle}>
        <Icon name="bell" size={20} />
        {unread > 0 && (
          <span aria-hidden="true" className="absolute -top-1.5 -right-1.5 min-w-[1.4rem] rounded-full bg-bad px-1 text-center text-xs font-bold leading-[1.4rem] text-white dark:text-paper">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div id={panelId} role="region" aria-label="Notifications" className="card absolute right-0 z-40 mt-1 w-80 max-w-[92vw] p-2 text-ink shadow-lg">
          <p className="label px-2 pt-1">Notifications</p>
          {!data?.items.length ? <p className="px-2 py-3 text-sm text-ink-soft">Nothing yet. You'll be told here when something is shared with you, added to your inventory, or when you're invited to a campaign or levelled up.</p> : (
            <ul className="mt-1 max-h-[65vh] divide-y divide-rule overflow-y-auto">
              {data.items.map((n) => (
                <li key={n.id} className="flex items-start gap-1 py-1">
                  <button type="button" className="min-h-[44px] flex-1 rounded-lg px-2 py-1 text-left hover:bg-paper-2"
                    onClick={() => { setOpen(false); if (n.link) nav(n.link); }}>
                    <span className="block text-sm">
                      {fresh.has(n.id) && <><span className="mr-1 rounded bg-accent px-1 text-xs font-bold text-accent-ink">New</span>{' '}</>}
                      {n.text}
                    </span>
                    <span className="block text-xs text-ink-soft">{[n.campaign_name, WHEN.format(new Date(n.created_at))].filter(Boolean).join(' · ')}</span>
                  </button>
                  <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-soft hover:bg-paper-2"
                    aria-label={`Dismiss: ${n.text}`} onClick={() => void m.run(() => del(`/api/notifications/${n.id}`))}>
                    <Icon name="close" size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
