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
          <li>To sign in you give an email address. It is stored on that server and used only to send sign-in links (or, if email isn't set up, the link is shown in the server's console).</li>
          <li>One cookie keeps you signed in for 30 days. It is not used for anything else, and signing out deletes the session.</li>
          <li>The DM decides who can see a campaign. Players see their own character and what the DM reveals.</li>
          <li>Content packs you add stay on the server you run; they are never uploaded anywhere.</li>
          <li>There are no analytics, trackers, ads, or third-party scripts. Fonts and assets are served by the app itself.</li>
          <li>The SRD rules data is bundled; the app never calls a game-content service while running.</li>
        </ul>
      </section>
    </article>
  );
}
