/** Product name, tagline, wordmark, and canonical brand palette for TimberTrail. */
export const APP_NAME = 'TimberTrail';
export const APP_TAGLINE = 'From Logs to Timber.';

/** The two halves of the wordmark, always joined with no space: "Timber" + "Trail". */
export const WORDMARK = { main: 'Timber', accent: 'Trail' } as const;

/** Canonical TimberTrail colour palette. */
export const BRAND_COLORS = {
  forest: '#103B35',
  teal: '#082C2B',
  saffron: '#FF8A00',
  timber: '#C77A32',
  timberLight: '#E8A559',
  timberDark: '#8A4E1A',
  timberEnd: '#F3C98B',
  outline: '#2E1A0E',
  warmWhite: '#F7F4ED',
  leaf: '#79A942',
  leafDark: '#4F7A26',
} as const;
