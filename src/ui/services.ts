/** App-wide singletons, created lazily once the SRD core chunk has loaded. */
import { loadCore, type SrdCore } from '@/data/srd';
import type { VitalsRules } from '@/model/vitals';
import { DexieRepository } from '@/store/dexieRepository';
import { CharacterService } from '@/store/service';

export function vitalsRulesFrom(core: SrdCore): VitalsRules {
  // SRD › Death Saving Throws ("three successes/failures"); Exhaustion condition ("die if ... level is 6").
  return {
    successesToStabilize: core.rules.deathSaves.successesToStabilize,
    failuresToDie: core.rules.deathSaves.failuresToDie,
    exhaustionMax: core.rules.exhaustion.maxLevel,
  };
}

let servicePromise: Promise<CharacterService> | undefined;
export function getService(): Promise<CharacterService> {
  servicePromise ??= Promise.resolve(new CharacterService(new DexieRepository(), loadCore().then(vitalsRulesFrom)));
  return servicePromise;
}
