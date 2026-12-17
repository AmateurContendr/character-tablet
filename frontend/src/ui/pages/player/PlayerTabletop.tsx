import { useState } from 'react';
import { api, post, useMutation, useQuery } from '@/api/client';
import type { Reach, SceneSummary, SceneView } from '@/api/types';
import { ErrorText, Loading } from '@/ui/components/common';
import { TabletopBoard } from '@/ui/components/Tabletop';

/** The scenes the DM shares with this player: move your own token, measure, check your ranges, end your turn. */
export function PlayerTabletop({ base, fill = false }: { base: string; fill?: boolean }) {
  const scenes = useQuery<SceneSummary[]>(`${base}/scenes`, { pollMs: 10000 });
  const [sid, setSid] = useState<number | null>(null);
  if (!scenes.data) return scenes.error ? <ErrorText>{scenes.error}</ErrorText> : <Loading />;
  const list = scenes.data;
  const current = list.find((s) => s.id === sid) ?? list[0];
  if (!current) return <p className="text-ink-soft">The DM hasn’t shared a scene with you yet.</p>;
  return (
    <div className={fill ? 'flex h-full flex-col gap-2' : 'space-y-2'}>
      {list.length > 1 && (
        <div role="tablist" aria-label="Scenes" className="flex flex-wrap gap-1">
          {list.map((s) => (
            <button key={s.id} role="tab" aria-selected={s.id === current.id} className={`btn ${s.id === current.id ? 'btn-primary' : ''}`} onClick={() => setSid(s.id)}>{s.name}</button>
          ))}
        </div>
      )}
      {fill ? <div className="flex min-h-0 flex-1 flex-col"><PlayerScene key={current.id} base={base} sid={current.id} fill /></div> : <PlayerScene key={current.id} base={base} sid={current.id} />}
    </div>
  );
}

function PlayerScene({ base, sid, fill = false }: { base: string; sid: number; fill?: boolean }) {
  const url = `${base}/scenes/${sid}`;
  const q = useQuery<SceneView>(url, { pollMs: 2500 });
  const { run, error } = useMutation();
  if (!q.data) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  const eid = q.data.turn?.encounter_id;
  return (
    <>
      <div className={fill ? 'min-h-0 flex-1' : ''}><TabletopBoard scene={q.data} role="player" fill={fill} actions={{
        moveToken: (id, x, y) => run(() => api(`${url}/tokens/${id}`, { method: 'PATCH', json: { x, y } })),
        measure: (x0, y0, x1, y1) => api<{ squares: number; feet: number }>(`${url}/measure`, { method: 'POST', json: { x0, y0, x1, y1 } }).catch(() => undefined),
        reach: (id) => api<Reach>(`${url}/tokens/${id}/reach`).catch(() => undefined),
        endTurn: eid ? () => void run(() => post(`${base}/encounters/${eid}/end-turn`)) : undefined,
      }} /></div>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
