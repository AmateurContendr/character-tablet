import { Link } from 'react-router-dom';
import { APP_NAME, APP_VERSION, SOURCE_CODE_URL, SRD_ATTRIBUTION, SRD51_ATTRIBUTION, UNOFFICIAL_DISCLAIMER } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';

export default function AboutPage() {
  return (
    <article className="max-w-prose">
      <PageHeader title={`About ${APP_NAME}`} subtitle={`Version ${APP_VERSION} · first draft`} />
      <section className="card mb-4 p-4" aria-labelledby="what">
        <h2 id="what" className="font-display mb-2 text-lg font-semibold">What this is</h2>
        <p>
          {APP_NAME} is a campaign manager for a DM and their players: party roster, NPC library and generator,
          maps with pins, money and loot with a full ledger, and a combat tracker. It works with the 2024 SRD rules (SRD 5.2.1).
        </p>
        <p className="mt-2">It does not roll dice, run a virtual tabletop, or chat.</p>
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
          come from tables written for this app. Everything else is entered by you and labeled “User-created”.
        </p>
        <h3 className="mt-3 font-semibold">Licenses</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>App source code: GNU Affero General Public License v3.0 (AGPL-3.0).</li>
          <li>SRD 5.2.1 and SRD 5.1 content: Creative Commons Attribution 4.0 International (CC-BY-4.0).</li>
          <li>Fonts: Cinzel, EB Garamond, Caveat, Dancing Script, Kalam, Patrick Hand and IM Fell English, SIL Open Font License 1.1; Homemade Apple, Apache License 2.0.</li>
        </ul>
        <h3 className="mt-3 font-semibold">Source code and privacy</h3>
        <nav aria-label="Legal" className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          <a className="inline-flex min-h-[44px] items-center font-semibold underline" href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer">Source code (AGPL-3.0)</a>
          <Link className="inline-flex min-h-[44px] items-center font-semibold underline" to="/privacy">Privacy</Link>
        </nav>
      </section>
    </article>
  );
}
