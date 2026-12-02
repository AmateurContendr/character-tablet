import { describe, expect, it } from 'vitest';
import { APP_NAME, SRD_ATTRIBUTION, SOURCE_CODE_URL } from './config';

describe('config', () => {
  it('has the verbatim SRD attribution', () => {
    expect(SRD_ATTRIBUTION).toBe(
      'This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.',
    );
  });
  it('app name carries no Wizards trademarks', () => {
    expect(APP_NAME).not.toMatch(/d&d|dnd|dungeons|dragons|wizards/i);
  });
  it('has a source code URL', () => {
    expect(SOURCE_CODE_URL).toMatch(/^https:\/\//);
  });
});
