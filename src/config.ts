/**
 * Single place for the app's identity. Rename the app by changing APP_NAME / APP_SHORT_NAME only.
 * Must not contain any Wizards of the Coast trademark (see CLAUDE.md legal rule 6).
 */
export const APP_NAME = 'Character Tablet';
export const APP_SHORT_NAME = 'Char Tablet';
export const APP_DESCRIPTION =
  'A fast, phone-first character sheet that works with the 2024 SRD rules. Unofficial fan tool.';

/**
 * AGPL-3.0 requires offering the source to users of the network service. Set
 * VITE_SOURCE_CODE_URL at build time to point at your fork; the footer always shows this link.
 */
export const SOURCE_CODE_URL: string =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SOURCE_CODE_URL) ||
  'https://github.com/character-tablet/character-tablet';

export const APP_VERSION = '0.1.0';

export const THEME_COLOR = '#6b2f1a';
export const BACKGROUND_COLOR = '#f4ead5';

/** Verbatim attribution required by CC-BY-4.0 for SRD 5.2.1 (CLAUDE.md legal rule 5). Do not edit. */
export const SRD_ATTRIBUTION =
  'This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.';

export const UNOFFICIAL_DISCLAIMER = `${APP_NAME} is an unofficial fan tool. It is not affiliated with, endorsed, sponsored, or approved by Wizards of the Coast LLC. It works with the 2024 SRD rules.`;
