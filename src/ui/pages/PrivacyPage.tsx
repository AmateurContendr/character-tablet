import { APP_NAME } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';

export default function PrivacyPage() {
  return (
    <article className="max-w-prose">
      <PageHeader title="Privacy" />
      <section className="card p-4 space-y-3">
        <p className="text-lg font-semibold">All data stays on your device.</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>{APP_NAME} has no accounts, no server, and no cloud storage (for now).</li>
          <li>Your characters are stored in this browser’s local database (IndexedDB) on this device only.</li>
          <li>There are no analytics, trackers, ads, or third-party scripts. Fonts and all assets are served from this site.</li>
          <li>The app does not contact any game-content service while you use it; the rules reference is bundled with the app.</li>
          <li>Exported backups are files you save yourself. We never see them.</li>
        </ul>
        <p>
          Because nothing leaves your device, clearing your browser data or uninstalling the app deletes your
          characters. Export a backup regularly (Settings → Backup).
        </p>
      </section>
    </article>
  );
}
