/**
 * Billings rules scenarios. ⚠️ Identical copy in lifecycle/src/__tests__/fixtures/billings-scenarios.ts
 *
 * Day codes:  R heavy bleeding · r light bleeding · S spotting · D dry · M moist + sticky
 *             C moist + creamy · W wet + cloudy stretchy · P slippery + clear stretchy · _ not recorded
 * Suffixes:   * intercourse · ! marked as Peak by the user
 */
import type { Bip } from '../../src/domain/billings.js';

export interface Scenario {
  name: string;
  bip?: Bip;
  days: string;
  rules: string;
  stamps?: string;
  counts?: string;
}

/** rules: one token per day. stamps: R red · S spotting · G green · W white · Y yellow · N none. counts: change count, P+n as p1..p3, '-' none */
export const scenarios: Scenario[] = [
  {
    name: 'dry BIP, alternate evenings, change, Peak and count',
    days: 'R R r D D* D M M P P M D D D D',
    rules: 'MENSTRUATION MENSTRUATION MENSTRUATION_LIGHT BIP_AVAILABLE BIP_AVAILABLE BIP_ALTERNATE_WAIT CHANGE CHANGE PEAK_SIGN PEAK PEAK_COUNT PEAK_COUNT PEAK_COUNT POST_PEAK POST_PEAK',
    stamps: 'R R R G G G W W W W W W W G G',
    counts: '- - - - - - - - - - p1 p2 p3 - -',
  },
  {
    name: 'Early Day Rule 4: count 1-2-3 when the BIP returns after a change',
    days: 'R R D M D D D D',
    rules: 'MENSTRUATION MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT BIP_AVAILABLE',
    stamps: 'R R G W G G G G',
    counts: '- - - - 1 2 3 -',
  },
  {
    name: 'spotting before the Peak is a change',
    days: 'R D S D D D D',
    rules: 'MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT BIP_AVAILABLE',
    stamps: 'R G S G G G G',
    counts: '- - - 1 2 3 -',
  },
  {
    name: 'a new change restarts the count',
    days: 'R D M D D M D D D D',
    rules: 'MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT BIP_AVAILABLE',
    counts: '- - - 1 2 - 1 2 3 -',
  },
  {
    name: 'days without record do not advance the count',
    days: 'R D M D _ D D D',
    rules: 'MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT NO_DATA CHANGE_COUNT CHANGE_COUNT BIP_AVAILABLE',
    counts: '- - - 1 - 2 3 -',
  },
  {
    name: 'BIP of unchanging discharge (moist + sticky)',
    bip: { sensation: 'MOIST', mucus: 'STICKY' },
    days: 'R D M M W M M M M',
    rules: 'MENSTRUATION BIP_AVAILABLE BIP_AVAILABLE BIP_AVAILABLE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT BIP_AVAILABLE',
    stamps: 'R G Y Y W Y Y Y Y',
    counts: '- - - - - 1 2 3 -',
  },
  {
    name: 'creamy mucus is a change from a sticky-discharge BIP',
    bip: { sensation: 'MOIST', mucus: 'STICKY' },
    days: 'R M C M M M',
    rules: 'MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT',
  },
  {
    name: 'Peak marked by the user wins over automatic detection',
    days: 'R D P P! P M D D D D',
    rules: 'MENSTRUATION BIP_AVAILABLE PEAK_SIGN PEAK PEAK_COUNT PEAK_COUNT PEAK_COUNT POST_PEAK POST_PEAK POST_PEAK',
    counts: '- - - - p1 p2 p3 - - -',
  },
  {
    name: 'Peak not confirmed while slippery continues',
    days: 'R D M P P',
    rules: 'MENSTRUATION BIP_AVAILABLE CHANGE PEAK_SIGN PEAK_SIGN',
  },
  {
    name: 'post-Peak discharge and premenstrual spotting stay infertile',
    days: 'R D P M D D D C S',
    rules: 'MENSTRUATION BIP_AVAILABLE PEAK PEAK_COUNT PEAK_COUNT PEAK_COUNT POST_PEAK POST_PEAK POST_PEAK',
    stamps: 'R G W W W W G Y S',
  },
];

const CODES: Record<string, { bleeding: string; sensation: string; mucus: string }> = {
  R: { bleeding: 'HEAVY', sensation: 'WET', mucus: 'NONE' },
  r: { bleeding: 'LIGHT', sensation: 'WET', mucus: 'NONE' },
  S: { bleeding: 'SPOTTING', sensation: 'DRY', mucus: 'NONE' },
  D: { bleeding: 'NONE', sensation: 'DRY', mucus: 'NONE' },
  M: { bleeding: 'NONE', sensation: 'MOIST', mucus: 'STICKY' },
  C: { bleeding: 'NONE', sensation: 'MOIST', mucus: 'CREAMY' },
  W: { bleeding: 'NONE', sensation: 'WET', mucus: 'CLOUDY_STRETCHY' },
  P: { bleeding: 'NONE', sensation: 'SLIPPERY', mucus: 'CLEAR_STRETCHY' },
};

export function toObservations(days: string, start = '2026-01-01') {
  const out: { date: string; bleeding: string; sensation: string; mucus: string; peak: boolean; intercourse: boolean }[] = [];
  days.split(' ').forEach((token, i) => {
    const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    if (start !== '2026-01-01') throw new Error('fixed start');
    if (token.startsWith('_')) return;
    out.push({ date, ...CODES[token[0]!]!, peak: token.includes('!'), intercourse: token.includes('*') });
  });
  return { observations: out, today: new Date(Date.UTC(2026, 0, days.split(' ').length)).toISOString().slice(0, 10) };
}

export const STAMP_CODES: Record<string, string> = { RED: 'R', SPOTTING: 'S', GREEN: 'G', WHITE: 'W', YELLOW: 'Y', NONE: 'N' };
