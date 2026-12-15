/**
 * Single place for the app's identity. Rename the app by changing APP_NAME / APP_SHORT_NAME only.
 * Must not contain any Wizards of the Coast trademark.
 */
export const APP_NAME = 'Dungeon Tablet';
export const APP_SHORT_NAME = 'Dungeon Tab';
export const APP_DESCRIPTION =
  'A campaign manager for the DM and players: party, NPCs, maps, money and combat. Works with the 2024 SRD rules. Unofficial fan tool.';

/** AGPL-3.0: About & Legal (in every menu) always links to the source. Override with VITE_SOURCE_CODE_URL at build time. */
export const SOURCE_CODE_URL: string =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SOURCE_CODE_URL) ||
  'https://github.com/AmateurContendr/character-tablet';

/** Where the FastAPI back end lives. Empty = same origin (dev proxy, or FastAPI serving the build). */
export const API_BASE: string = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE) || '';

export const APP_VERSION = '0.2.0';

export const THEME_COLOR = '#26282b';
export const BACKGROUND_COLOR = '#f5f3ee';

/**
 * CC-BY-4.0 attributions, in the wording Wizards of the Coast publishes for each SRD. Do not edit.
 * Most content is SRD 5.2.1; the coin values and concentration DC come from SRD 5.1, so both are credited.
 * (The same texts are served by GET /api/srd/meta from backend/app/config.py.)
 */
export const SRD_ATTRIBUTION =
  'This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.';

export const SRD51_ATTRIBUTION =
  'This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.';

export const UNOFFICIAL_DISCLAIMER = `${APP_NAME} is an unofficial fan tool. It is not affiliated with, endorsed, sponsored, or approved by Wizards of the Coast LLC. It works with the 2024 SRD rules (SRD 5.2.1).`;

/** Where the sign-in page finds the date a just-deleted account goes for good (shown once, then forgotten). */
export const DELETED_NOTE_KEY = 'character-tablet.account-deleted';

/** Where to go after the sign-in link is opened (set by an invite page, read once by the verify page). */
export const AFTER_SIGN_IN_KEY = 'ct:after-sign-in';
