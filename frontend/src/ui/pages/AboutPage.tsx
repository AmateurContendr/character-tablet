import { APP_NAME, APP_VERSION, SOURCE_CODE_URL, SRD_ATTRIBUTION, UNOFFICIAL_DISCLAIMER } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';

export default function AboutPage() {
  return (
    <article className="max-w-prose">
      <PageHeader title={`About ${APP_NAME}`} subtitle={`Version ${APP_VERSION}`} />
      <section className="card p-4 mb-4" aria-labelledby="what">
        <h2 id="what" className="font-display text-lg font-semibold mb-2">What this is</h2>
        <p>
          {APP_NAME} is a fast, phone-first character sheet that works with the 2024 SRD rules. It keeps
          all of your data on this device, works offline once loaded, and lets you enter anything the
          SRD doesn’t cover as your own user-created content.
        </p>
        <p className="mt-2">It does not roll dice, run a virtual tabletop, or chat. It is a sheet.</p>
      </section>

      <section className="card p-4 mb-4" aria-labelledby="legal">
        <h2 id="legal" className="font-display text-lg font-semibold mb-2">Legal</h2>
        <h3 className="font-semibold mt-2">SRD attribution</h3>
        <p className="mt-1 [overflow-wrap:anywhere]">{SRD_ATTRIBUTION}</p>
        <h3 className="font-semibold mt-3">Unofficial fan tool</h3>
        <p className="mt-1">{UNOFFICIAL_DISCLAIMER}</p>
        <p className="mt-2">
          The only game content built into this app is the System Reference Document 5.2.1. Anything else
          you see in your characters was entered by you and is labeled “User-created”.
        </p>
        <h3 className="font-semibold mt-3">Licenses</h3>
        <ul className="list-disc pl-5 mt-1 space-y-1">
          <li>App source code: GNU Affero General Public License v3.0 (AGPL-3.0).</li>
          <li>SRD 5.2.1 content: Creative Commons Attribution 4.0 International (CC-BY-4.0).</li>
          <li>Fonts: Cinzel and EB Garamond, SIL Open Font License 1.1.</li>
        </ul>
        <p className="mt-3">
          <a className="underline font-semibold inline-flex min-h-[44px] items-center" href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer">
            Get the source code
          </a>
        </p>
      </section>
    </article>
  );
}
