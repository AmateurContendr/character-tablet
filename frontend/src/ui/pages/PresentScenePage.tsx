import { useParams } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { SceneView } from '@/api/types';
import { ErrorText, Loading } from '@/ui/components/common';
import { TabletopBoard } from '@/ui/components/Tabletop';

/** A scene for a screen the table watches (or a stream): exactly what players see, with the turn order. No
 * menus; the DM opens it from Combat › Battle map › Present on another screen. */
export default function PresentScenePage() {
  const { sid } = useParams();
  const q = useQuery<SceneView>(`/api/scenes/${sid}/present`, { pollMs: 2000 });
  return (
    <main className="flex h-screen flex-col bg-[#1d1b18] text-ink">
      <h1 className="sr-only">{q.data?.name ?? 'Scene'}</h1>
      {q.data ? <div className="min-h-0 flex-1"><TabletopBoard scene={q.data} role="present" actions={{}} fill /></div>
        : q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />}
      <button className="btn fixed right-2 top-2 z-20 opacity-70 hover:opacity-100 focus:opacity-100"
        onClick={() => (document.fullscreenElement ? void document.exitFullscreen() : void document.documentElement.requestFullscreen?.())}>
        Full screen
      </button>
    </main>
  );
}
