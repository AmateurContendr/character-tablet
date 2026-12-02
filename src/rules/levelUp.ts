/** "What changes at the next level" from the SRD class tables (Gaining a Level steps 1–5). */
import type { ClassInfo, ClassFeatureInfo } from '@/data/srd';
import type { Sheet } from '@/model/sheet';
import { abilityModifier, proficiencyBonusFor, type RulesData } from './compute';

export interface LevelUpPreview {
  classRef: string;
  className: string;
  fromClassLevel: number;
  toClassLevel: number;
  toCharacterLevel: number;
  hitDie: number | null;
  /** Fixed HP option: SRD Fixed Hit Points by Class + Con modifier (minimum 1). */
  hpFixed: number | null;
  conMod: number;
  profBonus: { from: number; to: number };
  features: ClassFeatureInfo[];
  subclassFeatures: ClassFeatureInfo[];
  choosesSubclass: boolean;
  slots: { from: number[]; to: number[] } | null;
  pact: { from?: { count: number; slotLevel: number }; to?: { count: number; slotLevel: number } } | null;
  columns: { label: string; from: string | undefined; to: string | undefined }[];
  maxed: boolean;
}

export function previewLevelUp(sheet: Sheet, data: RulesData, classRef: string, conScore: number): LevelUpPreview {
  const entry = sheet.classes.find((c) => c.classRef === classRef);
  const info: ClassInfo | undefined = data.classes.find((c) => c.key === classRef);
  const from = entry?.level ?? 0;
  const to = from + 1;
  const charLevel = sheet.classes.reduce((n, c) => n + c.level, 0);
  const conMod = abilityModifier(conScore, data.rules);
  const fixed = info ? data.rules.fixedHitPointsPerLevel[info.name] : undefined;
  const sub = info?.subclasses.find((s) => s.key === entry?.subclassRef);
  const at = (f: ClassFeatureInfo) => f.levels.some((l) => l.level === to);
  return {
    classRef,
    className: info?.name ?? 'Class',
    fromClassLevel: from,
    toClassLevel: to,
    toCharacterLevel: charLevel + 1,
    hitDie: info?.hitDie ?? null,
    hpFixed: fixed !== undefined ? Math.max(1, fixed + conMod) : null,
    conMod,
    profBonus: { from: proficiencyBonusFor(Math.max(1, charLevel), data.rules), to: proficiencyBonusFor(charLevel + 1, data.rules) },
    features: info?.features.filter(at) ?? [],
    subclassFeatures: sub?.features.filter(at) ?? [],
    choosesSubclass: !!info && info.subclassLevel === to && !entry?.subclassRef,
    slots: info && Object.keys(info.spellSlots).length ? { from: info.spellSlots[from] ?? [], to: info.spellSlots[to] ?? [] } : null,
    pact: info?.pactSlots ? { from: info.pactSlots[from], to: info.pactSlots[to] } : null,
    columns: (info?.columns ?? []).map((c) => ({ label: c.label, from: c.values[from], to: c.values[to] })).filter((c) => c.from !== c.to),
    maxed: to > 20,
  };
}
