import { useLayoutEffect, useRef } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { SceneSummary } from '@/api/types';
import { ErrorText, Loading } from '@/ui/components/common';
import { battleMapPath, NewSceneForm, SceneEditor, ScenePicker } from '@/ui/pages/dm/DmTabletop';
import { PlayerTabletop } from '@/ui/pages/player/PlayerTabletop';

/**
 * The Battle map add-on's own page: the virtual tabletop filling the screen below the menus. The page itself never
 * scrolls (owner's request: scrolling got in the way of moving the map); the wheel and drags act on the map.
 * DM routes: .../battle-map (first scene), .../battle-map/new (a new scene), .../battle-map/<scene id>[?scale=1].
 */
export default function BattleMapPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const ref = useScreenFill();
  return (
    <div ref={ref} className="flex flex-col gap-2 overflow-hidden" data-battle-map>
      {pid ? (
        <>
          <h1 className="font-display text-xl font-bold">Battle map</h1>
          <div className="min-h-0 flex-1"><PlayerTabletop base={`/api/campaigns/${cid}/as-player/${pid}`} fill /></div>
        </>
      ) : <DmBattleMap cid={cid} />}
    </div>
  );
}

function DmBattleMap({ cid }: { cid: number }) {
  const { scene } = useParams();
  const [search, setSearch] = useSearchParams();
  const nav = useNavigate();
  const scenes = useQuery<SceneSummary[]>(`/api/campaigns/${cid}/scenes`);
  const isNew = scene === 'new';
  const list = scenes.data ?? [];
  const current = isNew ? undefined : list.find((s) => s.id === Number(scene)) ?? list[0];
  return (
    <>
      <div className="flex shrink-0 items-end gap-2 overflow-x-auto pb-1">
        <h1 className="mr-2 shrink-0 self-center font-display text-xl font-bold">Battle map</h1>
        {list.length > 0 && !isNew && <ScenePicker list={list} value={current?.id ?? null} onPick={(id) => nav(battleMapPath(cid, `/${id}`))} />}
        {!isNew && <Link className="btn btn-primary shrink-0" to={battleMapPath(cid, '/new')}>+ New scene</Link>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {!scenes.data ? (scenes.error ? <ErrorText>{scenes.error}</ErrorText> : <Loading />)
          : isNew ? (
            <div className="h-full overflow-y-auto">
              <NewSceneForm cid={cid} onCancel={() => nav(battleMapPath(cid))}
                onCreated={(id) => nav(battleMapPath(cid, `/${id}?scale=1`))} />
            </div>
          ) : current ? (
            <SceneEditor key={current.id} cid={cid} sid={current.id} fill scaleOpen={search.get('scale') === '1'}
              onScaleDone={() => { if (search.has('scale')) setSearch({}, { replace: true }); }} />
          ) : (
            <p className="text-ink-soft">No scenes yet. Press New scene: a scene is one map with a square grid, tokens and fog of war, and you choose which players can see it.</p>
          )}
      </div>
    </>
  );
}

/** Size an element to fill the window from where it starts down to the bottom, and stop the page from scrolling
 * while it is shown. */
function useScreenFill() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const html = document.documentElement;
    const before = { html: html.style.overflow, body: document.body.style.overflow };
    window.scrollTo(0, 0);
    html.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    const size = () => {
      const top = el.getBoundingClientRect().top;
      el.style.height = `${Math.max(320, window.innerHeight - top - 12)}px`;
    };
    size();
    window.addEventListener('resize', size);
    return () => {
      window.removeEventListener('resize', size);
      html.style.overflow = before.html;
      document.body.style.overflow = before.body;
    };
  }, []);
  return ref;
}
