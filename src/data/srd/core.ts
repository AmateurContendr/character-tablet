/**
 * Core SRD 5.2.1 dataset (everything except spells, magic items, creatures, which load lazily).
 * This is the only place (with ./lazy.ts) that imports snapshot JSON.
 */
import classesJson from './snapshot/classes.json';
import speciesJson from './snapshot/species.json';
import backgroundsJson from './snapshot/backgrounds.json';
import featsJson from './snapshot/feats.json';
import weaponsJson from './snapshot/weapons.json';
import armorJson from './snapshot/armor.json';
import itemsJson from './snapshot/items.json';
import conditionsJson from './snapshot/conditions.json';
import rulesetsJson from './snapshot/rulesets.json';
import weaponPropertiesJson from './snapshot/weaponproperties.json';
import metaJson from './snapshot/meta.json';
import {
  deriveArmor, deriveBackgrounds, deriveClasses, deriveFeats, deriveItems, deriveRulesTables, deriveSpecies, deriveWeapons,
  type ArmorInfo, type BackgroundInfo, type ClassInfo, type FeatInfo, type ItemInfo, type RulesTables, type SpeciesInfo, type WeaponInfo,
} from './derive';
import type {
  RawBackground, RawClass, RawFeat, RawRuleset, RawSpecies, SnapshotMeta, SrdArmor, SrdCondition, SrdItem, SrdWeapon, SrdWeaponPropertyDef,
} from './types';

export interface SrdCore {
  meta: SnapshotMeta;
  rules: RulesTables;
  classes: ClassInfo[];
  species: SpeciesInfo[];
  backgrounds: BackgroundInfo[];
  feats: FeatInfo[];
  weapons: WeaponInfo[];
  armor: ArmorInfo[];
  items: ItemInfo[];
  conditions: SrdCondition[];
  rulesets: RawRuleset[];
  weaponProperties: SrdWeaponPropertyDef[];
}

export const raw = {
  classes: classesJson as unknown as RawClass[],
  species: speciesJson as unknown as RawSpecies[],
  backgrounds: backgroundsJson as unknown as RawBackground[],
  feats: featsJson as unknown as RawFeat[],
  weapons: weaponsJson as unknown as SrdWeapon[],
  armor: armorJson as unknown as SrdArmor[],
  items: itemsJson as unknown as SrdItem[],
  conditions: conditionsJson as unknown as SrdCondition[],
  rulesets: rulesetsJson as unknown as RawRuleset[],
  weaponProperties: weaponPropertiesJson as unknown as SrdWeaponPropertyDef[],
  meta: metaJson as unknown as SnapshotMeta,
};

function build(): SrdCore {
  const rules = deriveRulesTables(raw.rulesets, raw.conditions);
  const feats = deriveFeats(raw.feats);
  return {
    meta: raw.meta,
    rules,
    classes: deriveClasses(raw.classes, rules.skills),
    species: deriveSpecies(raw.species),
    backgrounds: deriveBackgrounds(raw.backgrounds, rules.skills, feats),
    feats,
    weapons: deriveWeapons(raw.weapons, raw.items),
    armor: deriveArmor(raw.armor, raw.items),
    items: deriveItems(raw.items),
    conditions: [...raw.conditions].sort((a, b) => a.name.localeCompare(b.name)),
    rulesets: raw.rulesets,
    weaponProperties: raw.weaponProperties,
  };
}

export const core: SrdCore = build();
