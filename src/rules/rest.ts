/**
 * Builds the recovery plan for a rest from SRD text in the snapshot:
 *  - resource recharge sentences on class/species features ("regain one expended use when you finish a Short Rest ...");
 *  - Spellcasting: "You regain all expended slots when you finish a Long Rest";
 *    Pact Magic: "You regain all expended Pact Magic spell slots when you finish a Short or Long Rest";
 *  - Exhaustion: "Finishing a Long Rest removes 1 of your Exhaustion levels";
 *  - Temporary Hit Points: "last until they're depleted or you finish a Long Rest".
 * HP and Hit Point Dice recovery are chosen by the user (Rules Glossary rest rules aren't in the snapshot).
 */
import type { RulesTables } from '@/data/srd';
import type { RestPlan } from '@/model/vitals';
import type { Computed } from './compute';

export function planRest(kind: 'short' | 'long', c: Computed, rules: RulesTables): RestPlan {
  const resources: RestPlan['resources'] = {};
  for (const r of c.resources) {
    if (r.used === 0) continue;
    if (kind === 'long' && (r.recharge.long === 'all' || r.recharge.short === 'all')) resources[r.id] = 'all';
    else if (kind === 'short' && r.recharge.short === 'all') resources[r.id] = 'all';
    else if (kind === 'short' && r.recharge.short === 'one') resources[r.id] = 1;
  }
  const slotRules = c.classes.map((x) => x.info?.slotRecharge).filter((x): x is NonNullable<typeof x> => !!x);
  const pactRule = c.classes.find((x) => x.info?.pactSlots)?.info?.slotRecharge;
  const spellcastingRule = c.classes.filter((x) => x.info?.casterType === 'FULL' || x.info?.casterType === 'HALF').map((x) => x.info!.slotRecharge).find(Boolean);
  const restores = (r: { short: string; long: string } | undefined) => !!r && (kind === 'short' ? r.short === 'all' : r.long === 'all' || r.short === 'all');
  return {
    kind,
    resources,
    slots: slotRules.length > 0 && restores(spellcastingRule),
    pactSlots: restores(pactRule),
    exhaustionRemoved: kind === 'long' ? Math.min(c.exhaustion.level, rules.exhaustion.longRestRemoves) : 0,
    clearTemp: kind === 'long',
    hpRegained: 0,
    hitDiceRegained: {},
    hpMax: c.hp.max,
  };
}

/** Human-readable list of what the plan restores (for the rest dialog). */
export function describeRest(plan: RestPlan, c: Computed): string[] {
  const out: string[] = [];
  for (const [id, how] of Object.entries(plan.resources)) {
    const r = c.resources.find((x) => x.id === id);
    if (r) out.push(how === 'all' ? `${r.label}: all uses` : `${r.label}: ${how} use${how === 1 ? '' : 's'}`);
  }
  if (plan.slots && c.slots.some((s) => s.used > 0)) out.push('All spell slots');
  if (plan.pactSlots && c.pact && c.pact.used > 0) out.push('Pact Magic slots');
  if (plan.exhaustionRemoved) out.push(`Exhaustion −${plan.exhaustionRemoved}`);
  if (plan.clearTemp && c.hp.temp > 0) out.push('Temporary HP end');
  return out;
}
