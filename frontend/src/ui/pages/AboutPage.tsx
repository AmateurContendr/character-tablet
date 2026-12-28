import { APP_NAME, APP_VERSION, SOURCE_CODE_URL, SRD_ATTRIBUTION, SRD51_ATTRIBUTION, UNOFFICIAL_DISCLAIMER } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';

declare const __APP_UPDATED__: string;
const updated = new Date(__APP_UPDATED__).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

/** About & Legal: what the app is, SRD attribution, licenses, the source-code link and Privacy (one page). */
export default function AboutPage() {
  return (
    <article className="max-w-prose">
      <PageHeader title={`About ${APP_NAME}`} subtitle={<>{`Version ${APP_VERSION} · first draft`}
        <span className="block text-sm">Last updated <time dateTime={__APP_UPDATED__}>{updated}</time></span>
      </>} />
      <section className="card mb-4 p-4" aria-labelledby="what">
        <h2 id="what" className="font-display mb-2 text-lg font-semibold">What this is</h2>
        <p>
          {APP_NAME} is a campaign manager for a DM and their players: party roster, NPC library and generator,
          maps with pins, money and loot with a full ledger, and a combat tracker. It works with the 2024 SRD rules (SRD 5.2.1).
        </p>
        <p className="mt-2">It does not roll dice or chat.</p>
      </section>
      <section className="card mb-4 p-4" aria-labelledby="legal">
        <h2 id="legal" className="font-display mb-2 text-lg font-semibold">Legal</h2>
        <h3 className="mt-2 font-semibold">SRD attribution</h3>
        <p className="mt-1 [overflow-wrap:anywhere]">{SRD_ATTRIBUTION}</p>
        <p className="mt-1 [overflow-wrap:anywhere]">{SRD51_ATTRIBUTION}</p>
        <h3 className="mt-3 font-semibold">Unofficial fan tool</h3>
        <p className="mt-1">{UNOFFICIAL_DISCLAIMER}</p>
        <p className="mt-2">
          The only game content built into this app is the System Reference Document 5.2.1, plus two rules (coin values and the concentration DC) from SRD 5.1, which the open data source doesn't carry for 2024. NPC names, traits and quirks
          come from tables written for this app, and so does the built-in food and drink in the Library (labelled “App-made”). Everything else is entered by you and labeled “User-created”.
        </p>
        <h3 className="mt-3 font-semibold">Licenses</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>App source code: GNU Affero General Public License v3.0 (AGPL-3.0).</li>
          <li>SRD 5.2.1 and SRD 5.1 content: Creative Commons Attribution 4.0 International (CC-BY-4.0).</li>
          <li>Fonts: Cinzel, EB Garamond, Caveat, Dancing Script, Kalam, Patrick Hand and IM Fell English, SIL Open Font License 1.1; Homemade Apple, Apache License 2.0.</li>
        </ul>
        <h3 className="mt-3 font-semibold">Source code</h3>
        <nav aria-label="Legal" className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          <a className="inline-flex min-h-[44px] items-center font-semibold underline" href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer">Source code (AGPL-3.0)</a>
          <a className="inline-flex min-h-[44px] items-center font-semibold underline" href="#privacy" onClick={(e) => { e.preventDefault(); document.getElementById('privacy')?.scrollIntoView(); }}>Privacy</a>
        </nav>
      </section>
      <section className="card mb-4 p-4" aria-labelledby="privacy">
        <h2 id="privacy" className="font-display mb-2 text-lg font-semibold">Privacy</h2>
        <p className="font-semibold">Your campaign lives on the server you run.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>{APP_NAME} stores campaigns in a SQLite database on the machine running its back end. Nothing is sent anywhere else.</li>
          <li>To sign in you give an email address. It is stored on that server and used only to send sign-in links (or, if email isn't set up, the link is shown in the server's console).</li>
          <li>If the server has &ldquo;Sign in with Google&rdquo; and you use it, Google tells the server your Google account ID and email address, and Google learns that you signed in to this server. Nothing else is shared with Google, and the app loads nothing from Google.</li>
          <li>One cookie keeps you signed in: for 90 days with &ldquo;Remember me&rdquo;, or until the browser closes (24 hours at most) without it. It is not used for anything else, and signing out deletes the session.</li>
          <li>If the server uses Cloudflare to let people in, Cloudflare emails you a code, keeps you signed in with its own cookie (a month at most), and tells the server your email address.</li>
          <li>The DM decides who can see a campaign. Players see their own character and what the DM reveals.</li>
          <li>Content packs you add stay on the server you run; they are never uploaded anywhere.</li>
          <li>There are no analytics, trackers, ads, or third-party scripts. Fonts and assets are served by the app itself.</li>
          <li>The SRD rules data is bundled; the app never calls a game-content service while running.</li>
        </ul>
      </section>
    </article>
  );
}
