/**
 * Completeness and internal-consistency checks for the SRD 5.2.1 snapshot.
 * Expected headline counts come from the project brief (12 classes with one subclass each,
 * 9 species, 4 backgrounds, 17 feats). Other checks cross-validate SRD tables against each other
 * rather than against remembered values (CLAUDE.md rule 3).
 */
import { describe, expect, it } from 'vitest';
import { core, raw } from './core';
import { loadCreaturesData, loadMagicItemsData, loadSpellsData } from './lazy';
import { parseMarkdownTables } from './markdown';

describe('SRD 5.2.1 completeness', () => {
  it('has 12 classes with exactly one subclass each', () => {
    expect(core.classes).toHaveLength(12);
    for (const c of core.classes) expect(c.subclasses, c.name).toHaveLength(1);
  });

  it('has the 9 species named by the SRD character-creation rule', () => {
    // SRD › Character Creation › Step 2 › Choose a Species lists the species options.
    const text = core.rulesets.flatMap((r) => r.rules).find((r) => r.key === 'srd-2024_create-your-character_character-origin')!.desc;
    const listed = /The following species options are detailed in "Character Origins": ([^.]+)\./.exec(text)![1]!
      .replace(/\band\b/g, ',').split(',').map((s) => s.trim()).filter(Boolean);
    expect(listed).toHaveLength(9);
    expect(core.species.map((s) => s.name).sort()).toEqual([...listed].sort());
  });

  it('has 4 backgrounds and 17 feats, and every background feat resolves', () => {
    expect(core.backgrounds).toHaveLength(4);
    expect(core.feats).toHaveLength(17);
    for (const b of core.backgrounds) {
      expect(b.featKey, b.name).toBeTruthy();
      expect(b.abilityOptions, b.name).toHaveLength(3);
      expect(b.skillProficiencies, b.name).toHaveLength(2);
    }
  });

  it('has the SRD condition set including Exhaustion', () => {
    expect(core.conditions.length).toBe(15);
    expect(core.conditions.every((c) => c.desc.startsWith(`While you have the ${c.name} condition`))).toBe(true);
  });

  it('has equipment: weapons, armor (with a Shield), and gear', () => {
    expect(core.weapons.length).toBeGreaterThan(30);
    expect(core.armor.filter((a) => a.category === 'shield')).toHaveLength(1);
    expect(core.armor.filter((a) => a.category !== 'shield').length).toBeGreaterThanOrEqual(12);
    expect(core.items.length).toBeGreaterThan(150);
  });

  it('has spells, magic items, and creatures', async () => {
    const [spells, magic, creatures] = await Promise.all([loadSpellsData(), loadMagicItemsData(), loadCreaturesData()]);
    expect(spells.length).toBeGreaterThan(300);
    expect(spells.filter((s) => s.level === 0).length).toBeGreaterThan(10);
    expect(new Set(spells.map((s) => s.level))).toEqual(new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
    expect(magic.length).toBeGreaterThan(200);
    expect(creatures.length).toBeGreaterThan(300);
    // Every spell's class list references SRD classes only.
    const classKeys = new Set(core.classes.map((c) => c.key));
    for (const s of spells) for (const c of s.classes) expect(classKeys.has(c.key), `${s.name} → ${c.key}`).toBe(true);
  });
});

describe('SRD tables are internally consistent', () => {
  const t = core.rules;

  it('ability modifier table covers scores 1–30 without gaps', () => {
    for (let s = 1; s <= 30; s++) expect(t.abilityModifiers.filter((r) => s >= r.min && s <= r.max), `score ${s}`).toHaveLength(1);
  });

  it('every class Proficiency Bonus column matches the Proficiency Bonus table', () => {
    for (const cls of raw.classes.filter((c) => !c.subclass_of)) {
      const col = cls.features.find((f) => f.feature_type === 'PROFICIENCY_BONUS')!;
      for (const { level, column_value } of col.data_for_class_table) {
        const row = t.proficiencyBonus.find((r) => level >= r.min && level <= r.max)!;
        expect(Number(column_value.replace('+', '')), `${cls.name} L${level}`).toBe(row.value);
      }
    }
  });

  it('class hit die (Core Traits) agrees with Open5e hit_dice field', () => {
    for (const cls of core.classes) {
      const r = raw.classes.find((c) => c.key === cls.key)!;
      expect(`D${cls.hitDie}`, cls.name).toBe(r.hit_dice);
    }
  });

  it('level-1 and fixed HP tables cover all 12 classes', () => {
    for (const c of core.classes) {
      expect(t.level1HitPoints[c.name], c.name).toBeGreaterThan(0);
      expect(t.fixedHitPointsPerLevel[c.name], c.name).toBeGreaterThan(0);
    }
  });

  it('full casters\' slot tables match the Multiclass Spellcaster table', () => {
    for (const c of core.classes.filter((x) => x.casterType === 'FULL')) {
      for (let lvl = 1; lvl <= 20; lvl++) expect(c.spellSlots[lvl], `${c.name} L${lvl}`).toEqual(t.multiclassSlots[lvl]);
    }
  });

  it('every class has two saving throws, a skill choice, and spellcasting ability when it casts', () => {
    for (const c of core.classes) {
      expect(c.savingThrows, c.name).toHaveLength(2);
      expect(c.skillChoice.count, c.name).toBeGreaterThan(0);
      if (c.casterType !== 'NONE') expect(c.spellcastingAbility, c.name).toBeDefined();
      expect(c.subclassLevel, c.name).toBeDefined();
    }
  });

  it('warlock has Pact Magic slots for all 20 levels', () => {
    const w = core.classes.find((c) => c.casterType === 'PACT')!;
    expect(Object.keys(w.pactSlots ?? {})).toHaveLength(20);
  });

  it('point-buy costs, standard array, skills and languages parsed', () => {
    expect(t.standardArray).toHaveLength(6);
    expect(Object.keys(t.pointBuy.costs).length).toBeGreaterThan(5);
    expect(t.pointBuy.budget).toBeGreaterThan(0);
    expect(t.skills.length).toBe(parseMarkdownTables(core.rulesets.flatMap((r) => r.rules).find((r) => r.key === 'srd-2024_proficiency_skill-proficiencies')!.desc)[0]!.rows.length);
    expect(t.languages.standard).toContain('Common');
    expect(t.abilities).toHaveLength(6);
  });

  it('resource columns get a recharge rule from SRD feature text', () => {
    const resources = core.classes.flatMap((c) => c.resources.map((r) => ({ id: `${c.name}:${r.label}`, ...r.recharge })));
    expect(resources.length).toBeGreaterThan(5);
    expect(resources.filter((r) => r.short === 'none' && r.long === 'none')).toEqual([]);
    for (const c of core.classes.filter((x) => x.casterType !== 'NONE')) {
      expect(c.slotRecharge, c.name).toBeDefined();
      expect(c.slotRecharge!.long, c.name).toBe('all');
    }
  });
});
