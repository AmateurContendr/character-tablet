import type { SharedItem } from '@/api/types';
import { Loading } from './common';

/** Items the party's characters hold and have shared, with who holds each. */
export function SharedItemList({ items }: { items?: SharedItem[] }) {
  if (!items) return <Loading />;
  if (!items.length) return <p className="text-ink-soft">No shared items yet.</p>;
  return (
    <ul className="divide-y divide-rule">
      {items.map((i) => (
        <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
          <span>{i.quantity > 1 && <strong>{i.quantity}× </strong>}{i.name}{i.rarity && <span className="ml-1 text-sm text-ink-soft">· {i.rarity}</span>}</span>
          <span className="text-sm text-ink-soft">Held by <strong className="text-ink">{i.holder_name}</strong></span>
        </li>
      ))}
    </ul>
  );
}
