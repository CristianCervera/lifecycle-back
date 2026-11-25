/**
 * Billings rules scenarios. ⚠️ Identical copy in lifecycle/src/__tests__/fixtures/billings-scenarios.ts
 *
 * Day codes:  R heavy bleeding · r light bleeding · S spotting · D dry · M moist + sticky
 *             K moist + crumbly · Q wet + watery · T moist + clear
 *             C moist + creamy · W wet + cloudy stretchy · P slippery + clear stretchy · _ not recorded
 * Suffixes:   * intercourse · ! marked as Peak by the user · ~ variants (see VARIANTS) · ^ marked as start of a new cycle
 */
import type { Bip } from '../../src/domain/billings.js';

export interface Scenario {
  name: string;
  bip?: Bip;
  days: string;
  rules: string;
  stamps?: string;
  counts?: string;
  symbols?: string;
  /** Number of cycles the chart is split into. */
  cycles?: number;
}

/** rules: one token per day. stamps: R red · S spotting · G green · W white · Y yellow · N none. counts: change count, P+n as p1..p3, '-' none */
export const scenarios: Scenario[] = [
  {
    name: 'dry BIP, alternate evenings, change, Peak and count',
    days: 'R R r D D* D M M P P M D D D D',
    rules: 'MENSTRUATION MENSTRUATION MENSTRUATION_LIGHT BIP_AVAILABLE BIP_AVAILABLE BIP_ALTERNATE_WAIT CHANGE CHANGE PEAK_SIGN PEAK PEAK_COUNT PEAK_COUNT PEAK_COUNT POST_PEAK POST_PEAK',
    stamps: 'R R R G G G W W W W Y G G G G',
    symbols: 'BLEEDING BLEEDING BLEEDING DRY DRY DRY FERTILE FERTILE FERTILE PEAK PEAK_DISCHARGE_1 PEAK_DRY_2 PEAK_DRY_3 DRY DRY',
    counts: '- - - - - - - - - - p1 p2 p3 - -',
  },
  {
    name: 'Early Day Rule 4: count 1-2-3 when the BIP returns after a change',
    days: 'R R D M D D D D',
    rules: 'MENSTRUATION MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT BIP_AVAILABLE',
    stamps: 'R R G W G G G G',
    symbols: 'BLEEDING BLEEDING DRY FERTILE DRY_1 DRY_2 DRY_3 DRY',
    counts: '- - - - 1 2 3 -',
  },
  {
    name: 'spotting before the Peak is a change',
    days: 'R D S D D D D',
    rules: 'MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT BIP_AVAILABLE',
    stamps: 'R G S G G G G',
    symbols: 'BLEEDING DRY SPOTTING DRY_1 DRY_2 DRY_3 DRY',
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
    symbols: 'BLEEDING DRY DISCHARGE DISCHARGE FERTILE DISCHARGE_1 DISCHARGE_2 DISCHARGE_3 DISCHARGE',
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
    name: 'spotting with mucus is fertile spotting; a chosen symbol overrides the suggestion',
    days: 'R D S~ M D~ D D',
    rules: 'MENSTRUATION BIP_AVAILABLE CHANGE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT',
    stamps: 'R G S W Y G G',
    symbols: 'BLEEDING DRY FERTILE_SPOTTING FERTILE DISCHARGE_1 DRY_2 DRY_3',
  },
  {
    name: 'new appearance types: crumbly is part of a discharge BIP, watery and clear are a change',
    bip: { sensation: 'MOIST', mucus: 'STICKY' },
    days: 'R K K Q K K K T K',
    rules: 'MENSTRUATION BIP_AVAILABLE BIP_AVAILABLE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT CHANGE CHANGE_COUNT',
    stamps: 'R Y Y W Y Y Y W Y',
  },
  {
    name: 'bleeding without a previous Peak is not a menstruation: same cycle, Early Day Rule 3',
    days: 'R R D M D D D R R D D D D',
    cycles: 1,
    rules: 'MENSTRUATION MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT BLEEDING_CHANGE BLEEDING_CHANGE CHANGE_COUNT CHANGE_COUNT CHANGE_COUNT BIP_AVAILABLE',
    stamps: 'R R G W G G G R R G G G G',
    counts: '- - - - 1 2 3 - - 1 2 3 -',
  },
  {
    name: 'bleeding after the Peak (from P+4) starts a new cycle',
    days: 'R D M P M D D D D D R D',
    cycles: 2,
    rules: 'MENSTRUATION BIP_AVAILABLE CHANGE PEAK PEAK_COUNT PEAK_COUNT PEAK_COUNT POST_PEAK POST_PEAK POST_PEAK MENSTRUATION BIP_AVAILABLE',
  },
  {
    name: 'bleeding during the 3 days after the Peak does not start a cycle',
    days: 'R D P M R D D',
    cycles: 1,
    rules: 'MENSTRUATION BIP_AVAILABLE PEAK PEAK_COUNT PEAK_COUNT PEAK_COUNT POST_PEAK',
  },
  {
    name: 'a bleeding marked as the start of a period starts a cycle even without a recorded Peak',
    days: 'R D M D R^ R D',
    cycles: 2,
    rules: 'MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT MENSTRUATION MENSTRUATION BIP_AVAILABLE',
  },
  {
    name: 'first recorded cycle: its first bleeding is accepted (the Peak may predate the chart)',
    days: 'D M D R R D M D R D',
    cycles: 2,
    rules: 'BIP_AVAILABLE CHANGE CHANGE_COUNT MENSTRUATION MENSTRUATION BIP_AVAILABLE CHANGE CHANGE_COUNT BLEEDING_CHANGE CHANGE_COUNT',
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
    stamps: 'R G W Y G G G Y S',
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
  K: { bleeding: 'NONE', sensation: 'MOIST', mucus: 'CRUMBLY' },
  Q: { bleeding: 'NONE', sensation: 'WET', mucus: 'WATERY' },
  T: { bleeding: 'NONE', sensation: 'MOIST', mucus: 'CLEAR' },
};
/** Variants with ~: S~ spotting with moist sensation · D~ dry day where the woman chose «Discharge day 1». */
const VARIANTS: Record<string, { bleeding: string; sensation: string; mucus: string; symbol?: string }> = {
  'S~': { bleeding: 'SPOTTING', sensation: 'MOIST', mucus: 'NONE' },
  'D~': { bleeding: 'NONE', sensation: 'DRY', mucus: 'NONE', symbol: 'DISCHARGE_1' },
};

export function toObservations(days: string, start = '2026-01-01') {
  const out: { date: string; bleeding: string; sensation: string; mucus: string; peak: boolean; intercourse: boolean; symbol?: string; startsCycle: boolean }[] = [];
  days.split(' ').forEach((token, i) => {
    const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    if (start !== '2026-01-01') throw new Error('fixed start');
    if (token.startsWith('_')) return;
    const variant = VARIANTS[token.slice(0, 2)];
    out.push({ date, ...(variant ?? CODES[token[0]!]!), peak: token.includes('!'), intercourse: token.includes('*'), startsCycle: token.includes('^') });
  });
  return { observations: out, today: new Date(Date.UTC(2026, 0, days.split(' ').length)).toISOString().slice(0, 10) };
}

export const STAMP_CODES: Record<string, string> = { RED: 'R', SPOTTING: 'S', GREEN: 'G', WHITE: 'W', YELLOW: 'Y', NONE: 'N' };
