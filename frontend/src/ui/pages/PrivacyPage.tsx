import { APP_NAME } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';

export default function PrivacyPage() {
  return (
    <article className="max-w-prose">
      <PageHeader title="Privacy" />
      <section className="card space-y-3 p-4">
        <p className="text-lg font-semibold">Your campaign lives on the server you run.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>{APP_NAME} stores campaigns in a SQLite database on the machine running its back end. Nothing is sent anywhere else.</li>
          <li>There are no accounts in this version: the “Viewing as” switcher only changes what is shown. Anyone who can reach the server can open any view.</li>
          <li>There are no analytics, trackers, ads, or third-party scripts. Fonts and assets are served by the app itself.</li>
          <li>The SRD rules data is bundled; the app never calls a game-content service while running.</li>
        </ul>
      </section>
    </article>
  );
}
