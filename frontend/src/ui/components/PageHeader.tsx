import type { ReactNode } from 'react';

/** pinActions keeps the actions at the top right on phones too, instead of wrapping under the title. */
export function PageHeader({ title, subtitle, actions, pinActions = false }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; pinActions?: boolean }) {
  return (
    <header className={`heading-rule mb-4 flex justify-between gap-3 ${pinActions ? 'flex-nowrap items-start' : 'flex-wrap items-end'}`}>
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-bold text-ink md:text-3xl">{title}</h1>
        {subtitle && <p className="text-ink-soft">{subtitle}</p>}
      </div>
      {actions && <div className={`flex flex-wrap gap-2 no-print ${pinActions ? 'shrink-0 justify-end' : ''}`}>{actions}</div>}
    </header>
  );
}

/** Both Play tabs keep the current location beside the title on wide screens, above the page content. */
export function PlayHeader({ title, subtitle, actions, location }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; location: ReactNode }) {
  return (
    <div className="mb-3 grid items-start gap-3 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" data-testid="play-header">
      <PageHeader title={title} subtitle={subtitle} actions={actions} />
      <div className="min-w-0">{location}</div>
    </div>
  );
}
