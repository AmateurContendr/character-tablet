import { Suspense } from 'react';
import { Link, Outlet, useParams } from 'react-router-dom';
import { CharacterContext } from '@/ui/hooks/CharacterContext';
import { useCharacterData } from '@/ui/hooks/data';
import { OverrideProvider } from '@/ui/components/OverrideEditor';

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <p role="status" className="p-4 text-ink-soft">{label}</p>;
}

export default function CharacterLayout() {
  const { id = '' } = useParams();
  const handle = useCharacterData(id);
  if (handle === undefined) return <Loading label="Opening character…" />;
  if (handle === null || handle.sheet.deleted) {
    return (
      <div className="card p-4">
        <h1 className="font-display text-xl">Character not found</h1>
        <p className="mt-1">It may have been deleted on this device.</p>
        <Link className="btn mt-3" to="/">Back to characters</Link>
      </div>
    );
  }
  return (
    <CharacterContext value={handle}>
      <OverrideProvider>
        <Suspense fallback={<Loading />}>
          <Outlet />
        </Suspense>
      </OverrideProvider>
    </CharacterContext>
  );
}
