/**
 * Billings Ovulation Method – chart interpretation and rules engine.
 *
 * ⚠️ This file is self-contained on purpose: an identical copy lives in the front-end
 * (lifecycle/src/lib/billings-engine.ts) to preview the rules live while a day is being filled.
 * Keep both copies in sync (both repos run the same test scenarios).
 *
 * Observations: what the woman FEELS (sensation) and SEES (mucus) during the day.
 *
 * Basic Infertile Pattern (BIP / PBI): the unchanging pattern of the pre-ovulatory phase,
 * either "dry" or an "unchanging discharge". It is identified with an instructor.
 *
 * Early Day Rules (before the Peak):
 *  1. Avoid intercourse on days of heavy bleeding during menstruation.
 *  2. On BIP days intercourse is available in the evening, on alternate days.
 *  3. A change from the BIP (more mucus/wetness, or bleeding/spotting) means possible fertility.
 *  4. When the BIP returns after a change, count 3 days (1, 2, 3); the Early Day Rules
 *     apply again on the evening of the 4th day.
 * Peak Rule: the Peak is the last day of slippery sensation (recognised the next day).
 *  Count 3 days after it (P+1, P+2, P+3); from the 4th day, infertile until the next period.
 *
 * Menstruation: only bleeding that follows a Peak (after P+3) is a menstruation and starts a new
 * cycle. Bleeding not preceded by a Peak keeps the cycle in its pre-ovulatory phase: it may be due
 * to high oestrogen and is treated as a change (Early Day Rule 3). Exceptions: the first recorded
 * cycle (its Peak may predate the chart) and a bleeding explicitly marked as a new cycle.
 *
 * Stamps: RED bleeding · SPOTTING · GREEN dry BIP · YELLOW discharge BIP / post-peak discharge ·
 *         WHITE change / fertile mucus · NONE not recorded.
 *
 * Educational aid: it does not replace the guidance of a qualified instructor.
 */

export type BleedingType = 'NONE' | 'SPOTTING' | 'LIGHT' | 'MODERATE' | 'HEAVY';
export type SensationType = 'DRY' | 'MOIST' | 'WET' | 'SLIPPERY';
/**
 * What she sees. From least to most fertile:
 * NONE · STICKY / CRUMBLY · CREAMY / CLOUDY / BLOOD_TINGED · CLOUDY_STRETCHY / WATERY / CLEAR · CLEAR_STRETCHY
 */
export type MucusType =
  | 'NONE'
  | 'STICKY'
  | 'CRUMBLY'
  | 'CREAMY'
  | 'CLOUDY'
  | 'BLOOD_TINGED'
  | 'CLOUDY_STRETCHY'
  | 'WATERY'
  | 'CLEAR'
  | 'CLEAR_STRETCHY';
export const MUCUS_TYPES: MucusType[] = ['NONE', 'STICKY', 'CRUMBLY', 'CREAMY', 'CLOUDY', 'BLOOD_TINGED', 'CLOUDY_STRETCHY', 'WATERY', 'CLEAR', 'CLEAR_STRETCHY'];

export interface ObservationInput {
  date: string;
  bleeding: BleedingType;
  sensation: SensationType;
  mucus: MucusType;
  peak: boolean;
  intercourse: boolean;
  notes?: string | null;
  /** Stamp chosen by the woman (overrides the suggested one). */
  symbol?: SymbolCode | null;
  /** Marked by hand as the first day of a period (e.g. the Peak was not recorded). */
  startsCycle?: boolean;
}

/**
 * Official Billings chart symbols (stamps).
 *  BLEEDING red · SPOTTING red with dots · DRY green · DISCHARGE yellow · FERTILE white baby ·
 *  FERTILE_SPOTTING white baby with red dots · PEAK white baby with X ·
 *  PEAK_DRY_n / PEAK_DISCHARGE_n baby on green / yellow with the count after the Peak ·
 *  DRY_n / DISCHARGE_n green / yellow with the count after a change (Early Day Rule 4).
 */
export const SYMBOLS = [
  'BLEEDING', 'SPOTTING', 'DRY', 'DISCHARGE', 'FERTILE', 'FERTILE_SPOTTING', 'PEAK',
  'PEAK_DRY_1', 'PEAK_DRY_2', 'PEAK_DRY_3', 'PEAK_DISCHARGE_1', 'PEAK_DISCHARGE_2', 'PEAK_DISCHARGE_3',
  'DRY_1', 'DRY_2', 'DRY_3', 'DISCHARGE_1', 'DISCHARGE_2', 'DISCHARGE_3',
] as const;
export type SymbolCode = (typeof SYMBOLS)[number];

export interface SymbolParts {
  /** Background colour of the stamp. */
  base: Exclude<Stamp, 'NONE'>;
  baby: boolean;
  peak: boolean;
  count: number | null;
}

/** Decomposes a symbol into how it is drawn. */
export function symbolParts(code: SymbolCode): SymbolParts {
  const count = /_(\d)$/.exec(code)?.[1];
  const n = count ? Number(count) : null;
  if (code === 'BLEEDING') return { base: 'RED', baby: false, peak: false, count: null };
  if (code === 'SPOTTING') return { base: 'SPOTTING', baby: false, peak: false, count: null };
  if (code === 'FERTILE') return { base: 'WHITE', baby: true, peak: false, count: null };
  if (code === 'FERTILE_SPOTTING') return { base: 'SPOTTING', baby: true, peak: false, count: null };
  if (code === 'PEAK') return { base: 'WHITE', baby: true, peak: true, count: null };
  if (code.startsWith('PEAK_DRY')) return { base: 'GREEN', baby: true, peak: false, count: n };
  if (code.startsWith('PEAK_DISCHARGE')) return { base: 'YELLOW', baby: true, peak: false, count: n };
  if (code.startsWith('DRY')) return { base: 'GREEN', baby: false, peak: false, count: n };
  return { base: 'YELLOW', baby: false, peak: false, count: n };
}

/** Basic Infertile Pattern: the "highest" sensation and mucus that are still part of it. */
export interface Bip {
  sensation: SensationType;
  mucus: MucusType;
}
export const DRY_BIP: Bip = { sensation: 'DRY', mucus: 'NONE' };

export type Stamp = 'RED' | 'SPOTTING' | 'GREEN' | 'WHITE' | 'YELLOW' | 'NONE';
export type Fertility = 'MENSTRUATION' | 'BIP' | 'POSSIBLY_FERTILE' | 'FERTILE' | 'INFERTILE' | 'UNKNOWN';
export type Phase = 'MENSTRUAL' | 'PRE_PEAK' | 'PEAK' | 'POST_PEAK';

/** Which rule of the method applies to the day. */
export type RuleCode =
  | 'MENSTRUATION' // Early Day Rule 1 (heavy / moderate bleeding)
  | 'MENSTRUATION_LIGHT' // light bleeding: may hide mucus
  | 'BIP_AVAILABLE' // Early Day Rule 2
  | 'BIP_ALTERNATE_WAIT' // Early Day Rule 2: intercourse yesterday → wait one day
  | 'CHANGE' // Early Day Rule 3: point of change
  | 'BLEEDING_CHANGE' // Early Day Rule 3: bleeding not preceded by a Peak (not a menstruation)
  | 'CHANGE_COUNT' // Early Day Rule 4: count 1-2-3 after the change
  | 'PEAK_SIGN' // most fertile sign, Peak not confirmed yet
  | 'PEAK' // Peak day (confirmed)
  | 'PEAK_COUNT' // Peak Rule: P+1, P+2, P+3
  | 'POST_PEAK' // after P+3: infertile until next menstruation
  | 'NO_DATA';

export interface CycleDay {
  date: string;
  dayOfCycle: number;
  observation: ObservationInput | null;
  stamp: Stamp;
  fertility: Fertility;
  phase: Phase;
  rule: RuleCode;
  /** Symbol shown on the chart: the one chosen by the woman, or the suggested one. */
  symbol: SymbolCode | null;
  /** Symbol suggested by the rules for this observation. */
  suggestedSymbol: SymbolCode | null;
  isPeak: boolean;
  /** 1, 2 or 3 for the three days following the Peak. */
  peakCount: number | null;
  /** 1, 2 or 3 for the BIP days counted after a change (Early Day Rule 4). */
  changeCount: number | null;
}

export interface Cycle {
  index: number;
  startDate: string;
  endDate: string;
  length: number;
  incompleteStart: boolean;
  isCurrent: boolean;
  peakDate: string | null;
  peakDay: number | null;
  peakSource: 'MANUAL' | 'AUTO' | null;
  postPeakLength: number | null;
  days: CycleDay[];
}

export interface CycleStats {
  completedCycles: number;
  averageLength: number | null;
  shortestLength: number | null;
  longestLength: number | null;
  averagePeakDay: number | null;
  averagePostPeakLength: number | null;
}

// ---- date helpers (ISO YYYY-MM-DD, timezone agnostic) ----
const DAY_MS = 86_400_000;
const toMs = (d: string) => {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, day);
};
const addDays = (d: string, n: number) => new Date(toMs(d) + n * DAY_MS).toISOString().slice(0, 10);
const diffDays = (a: string, b: string) => Math.round((toMs(a) - toMs(b)) / DAY_MS);

// ---- observation helpers ----
const SENSATION_RANK: Record<SensationType, number> = { DRY: 0, MOIST: 1, WET: 2, SLIPPERY: 3 };
const MUCUS_RANK: Record<MucusType, number> = {
  NONE: 0,
  STICKY: 1,
  CRUMBLY: 1,
  CREAMY: 2,
  CLOUDY: 2,
  BLOOD_TINGED: 2,
  CLOUDY_STRETCHY: 3,
  WATERY: 3,
  CLEAR: 3,
  CLEAR_STRETCHY: 4,
};

export const isMenstrual = (b: BleedingType) => b === 'LIGHT' || b === 'MODERATE' || b === 'HEAVY';
/** Highest fertility characteristic: slippery sensation or clear stretchy mucus. */
export const isPeakType = (o: ObservationInput) => o.sensation === 'SLIPPERY' || o.mucus === 'CLEAR_STRETCHY';
/** Any change from "dry and nothing seen". */
export const hasMucusSign = (o: ObservationInput) => o.sensation !== 'DRY' || o.mucus !== 'NONE';
/** The day is still within the Basic Infertile Pattern (nothing beyond it, no bleeding). */
export const matchesBip = (o: ObservationInput, bip: Bip) =>
  o.bleeding === 'NONE' && SENSATION_RANK[o.sensation] <= SENSATION_RANK[bip.sensation] && MUCUS_RANK[o.mucus] <= MUCUS_RANK[bip.mucus];

function detectPeak(days: { date: string; observation: ObservationInput | null }[]) {
  const manual = days.filter((d) => d.observation?.peak).at(-1);
  if (manual) return { date: manual.date, source: 'MANUAL' as const };
  // Automatic: last peak-type day followed by at least one observed non-peak-type day.
  for (let i = days.length - 1; i >= 0; i--) {
    const obs = days[i]!.observation;
    if (!obs || !isPeakType(obs) || isMenstrual(obs.bleeding)) continue;
    const next = days.slice(i + 1).find((d) => d.observation);
    if (next?.observation && !isPeakType(next.observation)) return { date: days[i]!.date, source: 'AUTO' as const };
  }
  return null;
}

const FERTILITY: Record<RuleCode, Fertility> = {
  MENSTRUATION: 'MENSTRUATION',
  MENSTRUATION_LIGHT: 'MENSTRUATION',
  BIP_AVAILABLE: 'BIP',
  BIP_ALTERNATE_WAIT: 'BIP',
  CHANGE: 'POSSIBLY_FERTILE',
  BLEEDING_CHANGE: 'POSSIBLY_FERTILE',
  CHANGE_COUNT: 'POSSIBLY_FERTILE',
  PEAK_SIGN: 'FERTILE',
  PEAK: 'FERTILE',
  PEAK_COUNT: 'FERTILE',
  POST_PEAK: 'INFERTILE',
  NO_DATA: 'UNKNOWN',
};

const bipStamp = (o: ObservationInput): Stamp => (hasMucusSign(o) ? 'YELLOW' : 'GREEN');

function suggestSymbol(
  stamp: Stamp,
  rule: RuleCode,
  o: ObservationInput,
  isPeak: boolean,
  peakCount: number | null,
  changeCount: number | null,
): SymbolCode | null {
  if (isPeak && stamp !== 'RED') return 'PEAK';
  if (stamp === 'RED') return 'BLEEDING';
  if (stamp === 'SPOTTING') return rule !== 'POST_PEAK' && hasMucusSign(o) ? 'FERTILE_SPOTTING' : 'SPOTTING';
  if (peakCount) return `${stamp === 'GREEN' ? 'PEAK_DRY' : 'PEAK_DISCHARGE'}_${peakCount}` as SymbolCode;
  if (changeCount) return `${stamp === 'GREEN' ? 'DRY' : 'DISCHARGE'}_${changeCount}` as SymbolCode;
  if (stamp === 'WHITE') return 'FERTILE';
  if (stamp === 'GREEN') return 'DRY';
  if (stamp === 'YELLOW') return 'DISCHARGE';
  return null;
}

/** Applies the rules of the method to every day of one cycle. */
function interpret(raw: { date: string; observation: ObservationInput | null }[], peakDate: string | null, bip: Bip): CycleDay[] {
  let countdown: number | null = null; // BIP days counted after a change (Early Day Rule 4)
  let menstruationOver = false;
  let prev: { observation: ObservationInput | null; rule: RuleCode } | null = null;

  return raw.map((d, i) => {
    const o = d.observation;
    const offset = peakDate ? diffDays(d.date, peakDate) : null;
    const base = { date: d.date, dayOfCycle: i + 1, observation: o, isPeak: offset === 0, peakCount: offset !== null && offset >= 1 && offset <= 3 ? offset : null };
    let rule: RuleCode;
    let stamp: Stamp;
    let phase: Phase;
    let changeCount: number | null = null;

    if (offset !== null && offset >= 0) {
      // ---- Peak Rule ----
      phase = offset <= 3 ? 'PEAK' : 'POST_PEAK';
      rule = offset === 0 ? 'PEAK' : offset <= 3 ? 'PEAK_COUNT' : 'POST_PEAK';
      if (!o) stamp = 'NONE';
      else if (isMenstrual(o.bleeding)) stamp = 'RED';
      else if (offset === 0) stamp = 'WHITE';
      else if (o.bleeding === 'SPOTTING') stamp = 'SPOTTING';
      else stamp = bipStamp(o); // P+1..P+3 are drawn as a baby on green / yellow with the count
    } else if (!o) {
      phase = 'PRE_PEAK';
      rule = 'NO_DATA';
      stamp = 'NONE';
    } else if (isMenstrual(o.bleeding) && !menstruationOver) {
      // ---- Early Day Rule 1 ----
      phase = 'MENSTRUAL';
      rule = o.bleeding === 'LIGHT' ? 'MENSTRUATION_LIGHT' : 'MENSTRUATION';
      stamp = 'RED';
    } else {
      menstruationOver = true;
      phase = 'PRE_PEAK';
      if (o.bleeding !== 'NONE' || !matchesBip(o, bip)) {
        // ---- Early Day Rule 3: point of change (mucus, wetness or bleeding) ----
        rule = isPeakType(o) && o.bleeding === 'NONE' ? 'PEAK_SIGN' : isMenstrual(o.bleeding) ? 'BLEEDING_CHANGE' : 'CHANGE';
        stamp = isMenstrual(o.bleeding) ? 'RED' : o.bleeding === 'SPOTTING' ? 'SPOTTING' : 'WHITE';
        countdown = 0;
      } else if (countdown !== null) {
        // ---- Early Day Rule 4: count 1-2-3 of BIP after the change ----
        countdown++;
        changeCount = countdown;
        rule = 'CHANGE_COUNT';
        stamp = bipStamp(o);
        if (countdown >= 3) countdown = null;
      } else {
        // ---- Early Day Rule 2: BIP, evenings, alternate days ----
        const yesterdayIntercourse = prev?.observation?.intercourse && (prev.rule === 'BIP_AVAILABLE' || prev.rule === 'BIP_ALTERNATE_WAIT');
        rule = yesterdayIntercourse ? 'BIP_ALTERNATE_WAIT' : 'BIP_AVAILABLE';
        stamp = bipStamp(o);
      }
    }

    prev = { observation: o, rule };
    const suggestedSymbol = o ? suggestSymbol(stamp, rule, o, base.isPeak, base.peakCount, changeCount) : null;
    const symbol = o?.symbol ?? suggestedSymbol;
    // A symbol chosen by the woman decides how the day is drawn on the chart.
    const shownStamp = o?.symbol ? symbolParts(o.symbol).base : stamp;
    return { ...base, stamp: shownStamp, phase, rule, fertility: FERTILITY[rule], changeCount, symbol, suggestedSymbol };
  });
}

/** Splits observations into cycles (a cycle starts on the first day of menstrual bleeding) and interprets them. */
export function buildCycles(input: ObservationInput[], today: string, bip: Bip = DRY_BIP): Cycle[] {
  if (input.length === 0) return [];
  const observations = [...input].sort((a, b) => a.date.localeCompare(b.date));
  const byDate = new Map(observations.map((o) => [o.date, o]));

  const first = observations[0]!;
  const starts: { date: string; incomplete: boolean }[] = [{ date: first.date, incomplete: !isMenstrual(first.bleeding) }];

  /** Peak of the cycle that started at `start`, looking only at days before `until`. */
  const peakBefore = (start: string, until: string) => {
    const days = Array.from({ length: diffDays(until, start) }, (_, i) => {
      const date = addDays(start, i);
      return { date, observation: byDate.get(date) ?? null };
    });
    return detectPeak(days);
  };

  for (const o of observations) {
    if (!isMenstrual(o.bleeding)) continue;
    const prev = byDate.get(addDays(o.date, -1));
    if (prev && isMenstrual(prev.bleeding)) continue; // same bleeding episode
    const current = starts.at(-1)!;
    if (o.date === current.date) continue;
    const peak = peakBefore(current.date, o.date);
    const afterPeak = !!peak && diffDays(o.date, peak.date) > 3;
    // In the first recorded cycle the Peak may predate the chart: its first bleed is accepted.
    const firstUnknownCycle = starts.length === 1 && current.incomplete;
    if (o.startsCycle || afterPeak || firstUnknownCycle) starts.push({ date: o.date, incomplete: false });
  }

  const lastObservation = observations.at(-1)!.date;
  return starts.map((start, index) => {
    const next = starts[index + 1];
    const isCurrent = !next;
    const endDate = next ? addDays(next.date, -1) : today > lastObservation && today >= start.date ? today : lastObservation;
    const length = diffDays(endDate, start.date) + 1;
    const raw = Array.from({ length }, (_, i) => {
      const date = addDays(start.date, i);
      return { date, observation: byDate.get(date) ?? null };
    });
    const peak = detectPeak(raw);
    return {
      index: index + 1,
      startDate: start.date,
      endDate,
      length,
      incompleteStart: start.incomplete,
      isCurrent,
      peakDate: peak?.date ?? null,
      peakDay: peak ? diffDays(peak.date, start.date) + 1 : null,
      peakSource: peak?.source ?? null,
      postPeakLength: peak && !isCurrent ? diffDays(endDate, peak.date) : null,
      days: interpret(raw, peak?.date ?? null, bip),
    };
  });
}

const avg = (values: number[]) => (values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : null);

export function computeStats(cycles: Cycle[]): CycleStats {
  const completed = cycles.filter((c) => !c.isCurrent && !c.incompleteStart);
  const lengths = completed.map((c) => c.length);
  return {
    completedCycles: completed.length,
    averageLength: avg(lengths),
    shortestLength: lengths.length ? Math.min(...lengths) : null,
    longestLength: lengths.length ? Math.max(...lengths) : null,
    averagePeakDay: avg(completed.flatMap((c) => (c.peakDay ? [c.peakDay] : []))),
    averagePostPeakLength: avg(completed.flatMap((c) => (c.postPeakLength !== null ? [c.postPeakLength] : []))),
  };
}
