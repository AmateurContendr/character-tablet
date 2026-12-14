import { Link } from 'react-router-dom';
import { SOURCE_CODE_URL, SRD_ATTRIBUTION, SRD51_ATTRIBUTION, UNOFFICIAL_DISCLAIMER } from '@/config';

export function Footer() {
  return (
    <footer className="no-print mt-10 border-t border-rule px-4 pt-4 pb-6 text-sm text-ink-soft" role="contentinfo">
      <p className="mb-2 [overflow-wrap:anywhere]">{SRD_ATTRIBUTION}</p>
      <p className="mb-2 [overflow-wrap:anywhere]">{SRD51_ATTRIBUTION}</p>
      <p className="mb-3">{UNOFFICIAL_DISCLAIMER}</p>
      <nav aria-label="Legal" className="flex flex-wrap gap-x-4 gap-y-1">
        <a className="underline min-h-[44px] inline-flex items-center" href={SOURCE_CODE_URL} rel="noopener noreferrer" target="_blank">
          Source code (AGPL-3.0)
        </a>
        <Link className="underline min-h-[44px] inline-flex items-center" to="/about">About &amp; Legal</Link>
        <Link className="underline min-h-[44px] inline-flex items-center" to="/privacy">Privacy</Link>
      </nav>
    </footer>
  );
}
