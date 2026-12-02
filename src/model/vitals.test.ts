import { describe, expect, it } from 'vitest';
import { core } from '@/data/srd/core';
import { fakeClock } from './clock';
import { applyOp, compact, currentHp, emptyVitals, makeOp, mergeOps, replay, UNCONSCIOUS, type VitalsOpBody, type VitalsRules, type VitalsState } from './vitals';

// Thresholds come from the SRD snapshot (Death Saving Throws rule, Exhaustion condition).
const rules: VitalsRules = {
  successesToStabilize: core.rules.deathSaves.successesToStabilize,
  failuresToDie: core.rules.deathSaves.failuresToDie,
  exhaustionMax: core.rules.exhaustion.maxLevel,
};
const run = (ops: VitalsOpBody[], s: VitalsState = emptyVitals()) => ops.reduce((acc, op) => applyOp(acc, op, rules), s);

describe('vitals operations', () => {
  it('temporary HP is lost first (SRD example: 5 temp, 7 damage → lose 2 HP)', () => {
    const s = run([{ type: 'setTemp', amount: 5 }, { type: 'damage', amount: 7, hpMax: 20 }]);
    expect(s.temp).toBe(0);
    expect(currentHp(s, 20)).toBe(18);
  });

  it('healing cannot exceed max (SRD example: 14/20 healed 8 → 20)', () => {
    const s = run([{ type: 'damage', amount: 6, hpMax: 20 }, { type: 'heal', amount: 8, hpMax: 20 }]);
    expect(currentHp(s, 20)).toBe(20);
  });

  it('dropping to 0 adds Unconscious; massive damage kills (SRD example: max 12, at 6, take 18)', () => {
    const s = run([{ type: 'damage', amount: 6, hpMax: 12 }, { type: 'damage', amount: 18, hpMax: 12 }]);
    expect(s.dead).toBe(true);
    const ko = run([{ type: 'damage', amount: 13, hpMax: 12 }]);
    expect(ko.dead).toBe(false);
    expect(currentHp(ko, 12)).toBe(0);
    expect(ko.conditions).toContain(UNCONSCIOUS);
  });

  it('death saves: failures from damage at 0 (2 on crit), stabilize on successes, reset on healing', () => {
    let s = run([{ type: 'damage', amount: 10, hpMax: 10 }]);
    s = run([{ type: 'damage', amount: 1, hpMax: 10, critical: true }], s);
    expect(s.deathSaves.failures).toBe(2);
    s = run([{ type: 'heal', amount: 1, hpMax: 10 }], s);
    expect(s.deathSaves).toEqual({ successes: 0, failures: 0 });
    expect(s.conditions).not.toContain(UNCONSCIOUS);

    let t = run([{ type: 'damage', amount: 10, hpMax: 10 }]);
    for (let i = 0; i < rules.successesToStabilize; i++) t = run([{ type: 'deathSave', result: 'success' }], t);
    expect(t.stable).toBe(true);
    // A Stable creature makes no death saves; taking damage makes it unstable (one failure).
    expect(run([{ type: 'deathSave', result: 'failure' }], t)).toEqual(t);
    t = run([{ type: 'damage', amount: 1, hpMax: 10 }], t);
    expect(t.stable).toBe(false);
    for (let i = 1; i < rules.failuresToDie; i++) t = run([{ type: 'deathSave', result: 'failure' }], t);
    expect(t.dead).toBe(true);
  });

  it('exhaustion clamps at the SRD maximum, which is fatal', () => {
    const s = run([{ type: 'setExhaustion', level: 99 }]);
    expect(s.exhaustion).toBe(rules.exhaustionMax);
    expect(s.dead).toBe(true);
  });

  it('slots, hit dice, resources, concentration', () => {
    const s = run([
      { type: 'spendSlot', level: 1 }, { type: 'spendSlot', level: 1 }, { type: 'restoreSlot', level: 1 },
      { type: 'spendSlot', level: 1, pact: true },
      { type: 'damage', amount: 5, hpMax: 10 },
      { type: 'spendHitDie', die: 8, healed: 4, hpMax: 10 },
      { type: 'useResource', id: 'rage', delta: 1, max: 2 }, { type: 'useResource', id: 'rage', delta: 5, max: 2 },
      { type: 'concentrate', name: 'Bless' },
    ]);
    expect(s.slotsUsed[1]).toBe(1);
    expect(s.pactSlotsUsed).toBe(1);
    expect(s.hitDiceUsed[8]).toBe(1);
    expect(currentHp(s, 10)).toBe(9);
    expect(s.resourcesUsed.rage).toBe(2);
    expect(s.concentration?.name).toBe('Bless');
  });

  it('rest applies the plan stored on the op', () => {
    const s = run([
      { type: 'spendSlot', level: 2 }, { type: 'useResource', id: 'a', delta: 2, max: 3 }, { type: 'useResource', id: 'b', delta: 2, max: 3 },
      { type: 'setExhaustion', level: 2 }, { type: 'setTemp', amount: 4 }, { type: 'damage', amount: 8, hpMax: 10 },
      { type: 'rest', plan: { kind: 'long', resources: { a: 'all', b: 1 }, slots: true, pactSlots: true, exhaustionRemoved: 1, clearTemp: true, hpRegained: 10, hitDiceRegained: {}, hpMax: 10 } },
    ]);
    expect(s.slotsUsed).toEqual({});
    expect(s.resourcesUsed).toEqual({ a: 0, b: 1 });
    expect(s.exhaustion).toBe(1);
    expect(s.temp).toBe(0);
    expect(currentHp(s, 10)).toBe(10);
  });
});

describe('op log', () => {
  it('replay is order-independent and deduplicates', () => {
    const a = fakeClock('dev-a', 0);
    const b = fakeClock('dev-b', 0);
    const ops = [
      makeOp('c', { type: 'damage', amount: 4, hpMax: 20 }, a),
      makeOp('c', { type: 'heal', amount: 2, hpMax: 20 }, b),
      makeOp('c', { type: 'addCondition', key: 'srd-2024_prone' }, a),
      makeOp('c', { type: 'damage', amount: 3, hpMax: 20 }, b),
    ];
    const forward = replay(ops, rules);
    const backward = replay([...ops].reverse(), rules);
    expect(backward).toEqual(forward);
    expect(replay([...ops, ...ops], rules)).toEqual(forward);
    expect(mergeOps(ops.slice(0, 2), ops.slice(1))).toHaveLength(4);
  });

  it('compaction preserves state', () => {
    const c = fakeClock('dev', 0);
    const ops = Array.from({ length: 10 }, (_, i) => makeOp('c', { type: 'damage', amount: i % 3, hpMax: 50 }, c));
    const full = replay(ops, rules);
    const { base, ops: rest } = compact(emptyVitals(), ops, ops[6]!.ts, rules);
    expect(rest).toHaveLength(4);
    expect(replay(rest, rules, base)).toEqual(full);
  });
});
