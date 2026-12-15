import { Link } from 'react-router-dom';

/**
 * A slim footer pinned to the very bottom of every page (the Shell is a full-height flex column and this comes last).
 * Only links: the SRD attributions, the disclaimer and the AGPL source-code link live on About & Legal.
 */
export function Footer() {
  return (
    <footer className="no-print border-t border-rule px-4 text-sm text-ink-soft" role="contentinfo">
      <nav aria-label="Site" className="mx-auto flex max-w-6xl flex-wrap justify-center gap-x-4">
        <Link className="inline-flex min-h-[44px] items-center underline" to="/about">About &amp; Legal</Link>
        <Link className="inline-flex min-h-[44px] items-center underline" to="/privacy">Privacy</Link>
      </nav>
    </footer>
  );
}
