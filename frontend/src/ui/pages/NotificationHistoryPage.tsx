import { useNavigate } from 'react-router-dom';
import { post, useMutation } from '@/api/client';
import { PageHeader } from '@/ui/components/PageHeader';
import { Section } from '@/ui/components/common';
import { markRead, NotificationLog } from '@/ui/components/Notifications';

/** Every notification you've had, newest first, with its date. Open one to go where it points; delete any. */
export default function NotificationHistoryPage() {
  const nav = useNavigate();
  const m = useMutation();
  return (
    <div className="space-y-3">
      <PageHeader title="Notification History" subtitle="Everything you've been told, newest first." />
      <Section title="Notifications" actions={
        <button type="button" className="btn text-sm" disabled={m.busy} onClick={() => void m.run(() => post('/api/notifications/read-all'))}>Mark all read</button>
      }>
        <NotificationLog base="/api/notifications" itemUrl={(id) => `/api/notifications/${id}`}
          onOpen={(n) => { void m.run(() => markRead(n.id)); nav(n.link); }}
          emptyText="Nothing yet. You'll be told when something is shared with you, added to your inventory, or when you're invited to a campaign or levelled up." />
      </Section>
    </div>
  );
}
