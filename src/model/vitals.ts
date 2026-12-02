/**
 * Vitals: the fast-changing, shareable part of a character (HP, conditions, exhaustion, death
 * saves, slots, hit dice, resources, concentration). Every change is an operation with a unique
 * id, timestamp and device id, appended to a log and folded into the current state. Ops carry the
 * context they need (e.g. hpMax at the time) so replay is deterministic on any device (Run B).
 *
 * Rule sources (SRD 5.2.1, from the snapshot):
 *  - Damage and Healing › Temporary Hit Points ("Lose Temporary Hit Points First", "They Don't Stack").
 *  - Damage and Healing › Healing ("can't exceed your Hit Point maximum").
 *  - Damage and Healing › Dropping to 0 Hit Points (Massive Damage, Falling Unconscious, Death Saving
 *    Throws: three successes → Stable, three failures → die, damage at 0 HP → failure (two if Critical Hit),
 *    "reset to zero when you regain any Hit Points or become Stable").
 *  - Rules Glossary › Exhaustion condition text (levels, death at max level).
 * Numeric thresholds are passed in as `VitalsRules`, derived from those SRD texts in src/data/srd.
 */
import { newId, type Clock } from './clock';

export const UNCONSCIOUS = 'srd-2024_unconscious';

export interface VitalsRules {
  successesToStabilize: number;
  failuresToDie: number;
  exhaustionMax: number;
}

export interface VitalsState {
  /** Damage taken below max (current HP = hpMax − damage, never below 0). */
  damage: number;
  temp: number;
  conditions: string[];
  exhaustion: number;
  deathSaves: { successes: number; failures: number };
  stable: boolean;
  dead: boolean;
  /** Spell slots expended, by slot level (1–9). */
  slotsUsed: Record<number, number>;
  pactSlotsUsed: number;
  /** Hit Point Dice expended, by die size (6, 8, 10, 12). */
  hitDiceUsed: Record<number, number>;
  /** Resource uses expended, by resource id. */
  resourcesUsed: Record<string, number>;
  concentration: { ref?: string; name: string } | null;
  heroicInspiration: boolean;
}

export const emptyVitals = (): VitalsState => ({
  damage: 0,
  temp: 0,
  conditions: [],
  exhaustion: 0,
  deathSaves: { successes: 0, failures: 0 },
  stable: false,
  dead: false,
  slotsUsed: {},
  pactSlotsUsed: 0,
  hitDiceUsed: {},
  resourcesUsed: {},
  concentration: null,
  heroicInspiration: false,
});

/** What a rest restores. Computed by the rules engine from SRD text, stored on the op for replay. */
export interface RestPlan {
  kind: 'short' | 'long';
  /** Resource id → how many uses to restore ("all" or a count). */
  resources: Record<string, 'all' | number>;
  slots: boolean;
  pactSlots: boolean;
  exhaustionRemoved: number;
  clearTemp: boolean;
  /** HP regained, chosen by the user in the rest dialog. */
  hpRegained: number;
  /** Hit Point Dice regained, by die size, chosen by the user. */
  hitDiceRegained: Record<number, number>;
  hpMax: number;
}

export type VitalsOpBody =
  | { type: 'damage'; amount: number; hpMax: number; critical?: boolean }
  | { type: 'heal'; amount: number; hpMax: number }
  | { type: 'setHp'; current: number; hpMax: number }
  | { type: 'setTemp'; amount: number }
  | { type: 'addCondition'; key: string }
  | { type: 'removeCondition'; key: string }
  | { type: 'setExhaustion'; level: number }
  | { type: 'deathSave'; result: 'success' | 'failure'; count?: number }
  | { type: 'resetDeathSaves' }
  | { type: 'stabilize' }
  | { type: 'revive' }
  | { type: 'spendSlot'; level: number; pact?: boolean }
  | { type: 'restoreSlot'; level: number; pact?: boolean }
  | { type: 'spendHitDie'; die: number; healed: number; hpMax: number }
  | { type: 'restoreHitDie'; die: number }
  | { type: 'useResource'; id: string; delta: number; max: number }
  | { type: 'setResourceUsed'; id: string; used: number }
  | { type: 'concentrate'; ref?: string; name: string }
  | { type: 'endConcentration' }
  | { type: 'setInspiration'; value: boolean }
  | { type: 'rest'; plan: RestPlan };

export type VitalsOp = VitalsOpBody & {
  id: string;
  characterId: string;
  ts: number;
  deviceId: string;
};

export function makeOp(characterId: string, body: VitalsOpBody, clock: Clock): VitalsOp {
  return { ...body, id: newId(), characterId, ts: clock.now(), deviceId: clock.deviceId };
}

/** Total order for ops: timestamp, then device id, then op id. Same on every device. */
export function compareOps(a: VitalsOp, b: VitalsOp): number {
  return a.ts - b.ts || (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const without = (xs: string[], x: string) => xs.filter((y) => y !== x);
const withItem = (xs: string[], x: string) => (xs.includes(x) ? xs : [...xs, x]);

export function currentHp(s: VitalsState, hpMax: number): number {
  return Math.max(0, hpMax - s.damage);
}

function regainHp(s: VitalsState, amount: number, hpMax: number): VitalsState {
  if (amount <= 0 || s.dead) return s;
  const wasAtZero = currentHp(s, hpMax) === 0;
  const damage = clamp(s.damage - amount, 0, hpMax);
  // Death saves reset when you regain any Hit Points; Unconscious from 0 HP ends.
  return wasAtZero
    ? { ...s, damage, stable: false, deathSaves: { successes: 0, failures: 0 }, conditions: without(s.conditions, UNCONSCIOUS) }
    : { ...s, damage };
}

function addFailures(s: VitalsState, n: number, rules: VitalsRules): VitalsState {
  const failures = Math.min(rules.failuresToDie, s.deathSaves.failures + n);
  return { ...s, stable: false, deathSaves: { ...s.deathSaves, failures }, dead: s.dead || failures >= rules.failuresToDie };
}

export function applyOp(s: VitalsState, op: VitalsOpBody, rules: VitalsRules): VitalsState {
  switch (op.type) {
    case 'damage': {
      if (op.amount <= 0 || s.dead) return s;
      let remaining = op.amount;
      const temp = Math.max(0, s.temp - remaining);
      remaining -= s.temp - temp;
      if (remaining <= 0) return { ...s, temp };
      const hp = currentHp(s, op.hpMax);
      if (hp === 0) {
        // Damage at 0 Hit Points: one failure (two on a Critical Hit); dies if damage ≥ HP max.
        const next = addFailures({ ...s, temp }, op.critical ? 2 : 1, rules);
        return remaining >= op.hpMax ? { ...next, dead: true } : next;
      }
      const overflow = remaining - hp;
      if (overflow < 0) return { ...s, temp, damage: s.damage + remaining };
      // Dropped to 0. Massive Damage: remainder ≥ HP max → dies outright.
      const atZero: VitalsState = { ...s, temp, damage: op.hpMax, deathSaves: { successes: 0, failures: 0 }, stable: false };
      if (overflow >= op.hpMax) return { ...atZero, dead: true };
      return { ...atZero, conditions: withItem(s.conditions, UNCONSCIOUS) };
    }
    case 'heal':
      return regainHp(s, op.amount, op.hpMax);
    case 'setHp': {
      const cur = clamp(op.current, 0, op.hpMax);
      const next = { ...s, damage: op.hpMax - cur };
      return cur > 0 && currentHp(s, op.hpMax) === 0 ? { ...next, deathSaves: { successes: 0, failures: 0 }, stable: false, conditions: without(s.conditions, UNCONSCIOUS) } : next;
    }
    case 'setTemp':
      // Temporary Hit Points don't stack: the new value replaces the old one (the user chooses which to keep).
      return { ...s, temp: Math.max(0, Math.floor(op.amount)) };
    case 'addCondition':
      return { ...s, conditions: withItem(s.conditions, op.key) };
    case 'removeCondition':
      return { ...s, conditions: without(s.conditions, op.key) };
    case 'setExhaustion': {
      const exhaustion = clamp(Math.floor(op.level), 0, rules.exhaustionMax);
      return { ...s, exhaustion, dead: s.dead || exhaustion >= rules.exhaustionMax };
    }
    case 'deathSave': {
      if (s.dead || s.stable) return s;
      const n = Math.max(1, op.count ?? 1);
      if (op.result === 'failure') return addFailures(s, n, rules);
      const successes = Math.min(rules.successesToStabilize, s.deathSaves.successes + n);
      if (successes >= rules.successesToStabilize) return { ...s, stable: true, deathSaves: { successes: 0, failures: 0 } };
      return { ...s, deathSaves: { ...s.deathSaves, successes } };
    }
    case 'resetDeathSaves':
      return { ...s, deathSaves: { successes: 0, failures: 0 } };
    case 'stabilize':
      return s.dead ? s : { ...s, stable: true, deathSaves: { successes: 0, failures: 0 } };
    case 'revive':
      return { ...s, dead: false, stable: false, deathSaves: { successes: 0, failures: 0 } };
    case 'spendSlot':
      if (op.pact) return { ...s, pactSlotsUsed: s.pactSlotsUsed + 1 };
      return { ...s, slotsUsed: { ...s.slotsUsed, [op.level]: (s.slotsUsed[op.level] ?? 0) + 1 } };
    case 'restoreSlot':
      if (op.pact) return { ...s, pactSlotsUsed: Math.max(0, s.pactSlotsUsed - 1) };
      return { ...s, slotsUsed: { ...s.slotsUsed, [op.level]: Math.max(0, (s.slotsUsed[op.level] ?? 0) - 1) } };
    case 'spendHitDie': {
      const used = { ...s.hitDiceUsed, [op.die]: (s.hitDiceUsed[op.die] ?? 0) + 1 };
      return regainHp({ ...s, hitDiceUsed: used }, op.healed, op.hpMax);
    }
    case 'restoreHitDie':
      return { ...s, hitDiceUsed: { ...s.hitDiceUsed, [op.die]: Math.max(0, (s.hitDiceUsed[op.die] ?? 0) - 1) } };
    case 'useResource': {
      const used = clamp((s.resourcesUsed[op.id] ?? 0) + op.delta, 0, Math.max(0, op.max));
      return { ...s, resourcesUsed: { ...s.resourcesUsed, [op.id]: used } };
    }
    case 'setResourceUsed':
      return { ...s, resourcesUsed: { ...s.resourcesUsed, [op.id]: Math.max(0, Math.floor(op.used)) } };
    case 'concentrate':
      return { ...s, concentration: { ref: op.ref, name: op.name } };
    case 'endConcentration':
      return { ...s, concentration: null };
    case 'setInspiration':
      return { ...s, heroicInspiration: op.value };
    case 'rest': {
      const p = op.plan;
      const resourcesUsed = { ...s.resourcesUsed };
      for (const [id, how] of Object.entries(p.resources)) {
        resourcesUsed[id] = how === 'all' ? 0 : Math.max(0, (resourcesUsed[id] ?? 0) - how);
      }
      const hitDiceUsed = { ...s.hitDiceUsed };
      for (const [die, n] of Object.entries(p.hitDiceRegained)) hitDiceUsed[Number(die)] = Math.max(0, (hitDiceUsed[Number(die)] ?? 0) - n);
      let next: VitalsState = {
        ...s,
        resourcesUsed,
        hitDiceUsed,
        slotsUsed: p.slots ? {} : s.slotsUsed,
        pactSlotsUsed: p.pactSlots ? 0 : s.pactSlotsUsed,
        exhaustion: Math.max(0, s.exhaustion - p.exhaustionRemoved),
        temp: p.clearTemp ? 0 : s.temp,
      };
      next = regainHp(next, p.hpRegained, p.hpMax);
      return next;
    }
  }
}

/** Fold a list of ops (any order) into state. Deterministic: sorts by compareOps and dedupes ids. */
export function replay(ops: VitalsOp[], rules: VitalsRules, base: VitalsState = emptyVitals()): VitalsState {
  const seen = new Set<string>();
  return [...ops].sort(compareOps).reduce((s, op) => {
    if (seen.has(op.id)) return s;
    seen.add(op.id);
    return applyOp(s, op, rules);
  }, base);
}

/** Merge two op logs (union by id), sorted. Used by import and, in Run B, by sync. */
export function mergeOps(a: VitalsOp[], b: VitalsOp[]): VitalsOp[] {
  const byId = new Map<string, VitalsOp>();
  for (const op of [...a, ...b]) byId.set(op.id, op);
  return [...byId.values()].sort(compareOps);
}

/**
 * Compaction: fold ops older than `before` into a base state so the log stays small.
 * Returns the new base and the remaining ops. Run B must only compact past the sync cursor.
 */
export function compact(base: VitalsState, ops: VitalsOp[], before: number, rules: VitalsRules): { base: VitalsState; ops: VitalsOp[] } {
  const sorted = [...ops].sort(compareOps);
  const old = sorted.filter((o) => o.ts < before);
  const rest = sorted.filter((o) => o.ts >= before);
  return { base: replay(old, rules, base), ops: rest };
}
