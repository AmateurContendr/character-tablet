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
