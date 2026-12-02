import { use, useCallback, useEffect, useMemo, useState } from 'react';
import { loadCore, peekCore, loadMagicItems, loadSpells, type SrdCore, type SrdMagicItem, type SrdSpell } from '@/data/srd';
import type { SheetChange } from '@/model/sheet';
import type { VitalsOpBody } from '@/model/vitals';
import { compute, type Computed, type RulesData } from '@/rules/compute';
import type { CharacterSummary, LoadedCharacter, CharacterService } from '@/store/service';
import { getService } from '@/ui/services';

/** Suspends until the SRD core chunk is loaded. */
export function useCore(): SrdCore {
  return use(loadCore());
}

/** Non-suspending variant: undefined until the core chunk has loaded (keeps first paint fast). */
export function useCoreLazy(): SrdCore | undefined {
  const [core, setCore] = useState<SrdCore | undefined>(peekCore);
  useEffect(() => { if (!core) void loadCore().then(setCore); }, [core]);
  return core;
}

export function useService(): CharacterService {
  return use(getService());
}

/** Re-render when the service reports a change (optionally for one character). */
function useChangeTick(svc: CharacterService, id?: string): number {
  const [tick, setTick] = useState(0);
  useEffect(() => svc.subscribe((changed) => { if (!id || changed === null || changed === id) setTick((t) => t + 1); }), [svc, id]);
  return tick;
}

export function useCharacterList(): CharacterSummary[] | undefined {
  const svc = useService();
  const tick = useChangeTick(svc);
  const [list, setList] = useState<CharacterSummary[]>();
  useEffect(() => {
    let live = true;
    svc.list().then((l) => { if (live) setList(l); });
    return () => { live = false; };
  }, [svc, tick]);
  return list;
}

export function useMeta<T>(key: string): [T | undefined, (v: T) => Promise<void>] {
  const svc = useService();
  const tick = useChangeTick(svc);
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let live = true;
    svc.getMeta<T>(key).then((v) => { if (live) setValue(v); });
    return () => { live = false; };
  }, [svc, key, tick]);
  const save = useCallback((v: T) => svc.setMeta(key, v), [svc, key]);
  return [value, save];
}

/** Lazy dataset loaders with state (no suspense, so the page can render without them). */
function useLazy<T>(load: () => Promise<T>, enabled: boolean): T | undefined {
  const [v, setV] = useState<T>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    load().then((x) => { if (live) setV(x); });
    return () => { live = false; };
  }, [load, enabled]);
  return v;
}
export const useSpells = (enabled = true) => useLazy<SrdSpell[]>(loadSpells, enabled);
export const useMagicItems = (enabled = true) => useLazy<SrdMagicItem[]>(loadMagicItems, enabled);

export interface CharacterHandle extends LoadedCharacter {
  computed: Computed;
  data: RulesData;
  update: (changes: SheetChange[]) => Promise<void>;
  act: (op: VitalsOpBody | VitalsOpBody[]) => Promise<unknown>;
  service: CharacterService;
}

export function useCharacterData(id: string): CharacterHandle | null | undefined {
  const core = useCore();
  const svc = useService();
  const tick = useChangeTick(svc, id);
  const [loaded, setLoaded] = useState<LoadedCharacter | null>();
  useEffect(() => {
    let live = true;
    svc.load(id).then((c) => { if (live) setLoaded(c ?? null); });
    return () => { live = false; };
  }, [svc, id, tick]);

  const needsMagic = !!loaded && Object.values(loaded.sheet.inventory).some((i) => i.ref.startsWith('magic:'));
  const magic = useMagicItems(needsMagic);
  const data: RulesData = useMemo(() => ({
    ...core,
    magicItems: magic ? new Map(magic.map((m) => [m.key, m])) : undefined,
  }), [core, magic]);

  const update = useCallback((changes: SheetChange[]) => svc.update(id, changes), [svc, id]);
  const act = useCallback((op: VitalsOpBody | VitalsOpBody[]) => svc.act(id, op), [svc, id]);
  const computed = useMemo(() => (loaded ? compute(loaded.sheet, loaded.vitals, data) : undefined), [loaded, data]);

  if (loaded === undefined) return undefined;
  if (loaded === null || !computed) return null;
  return { ...loaded, computed, data, update, act, service: svc };
}
