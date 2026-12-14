import { describe, expect, it } from 'vitest';
import { APP_NAME, SRD_ATTRIBUTION, SRD51_ATTRIBUTION, UNOFFICIAL_DISCLAIMER } from './config';

describe('config', () => {
  it('carries the SRD 5.2.1 and SRD 5.1 attributions', () => {
    expect(SRD_ATTRIBUTION).toContain('System Reference Document 5.2.1');
    expect(SRD51_ATTRIBUTION).toContain('System Reference Document 5.1');
    expect(SRD_ATTRIBUTION).toContain('https://creativecommons.org/licenses/by/4.0/legalcode');
  });
  it('has no Wizards trademarks in the app name', () => {
    expect(APP_NAME).not.toMatch(/D&D|Dungeons|Dragons|Wizards|Beyond/i);
    expect(UNOFFICIAL_DISCLAIMER).toContain('unofficial');
  });
});
