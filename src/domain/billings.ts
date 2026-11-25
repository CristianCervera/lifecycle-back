/**
 * Billings Ovulation Method – chart interpretation.
 *
 * The method is based on the woman's daily observation of the sensation at the vulva
 * and the appearance of the cervical mucus. This module turns raw observations into
 * the classic stamp chart:
 *
 *  - RED       → menstrual bleeding
 *  - SPOTTING  → spotting / light irregular bleeding
 *  - GREEN     → dry day, no mucus
 *  - WHITE     → mucus present (possible fertility). Peak day and P+1..P+3 are WHITE too
 *  - YELLOW    → post-peak infertile days with an unchanging discharge
 *  - NONE      → day without observation
 *
 * Peak Day: the LAST day of the most fertile characteristic (slippery/lubricative
 * sensation or clear, stretchy mucus). It can only be identified the following day,
 * when the change is noticed. The fertile time lasts until the end of the third day
 * after the Peak (P+3).
 *
 * This is an educational aid and does not replace guidance from a qualified instructor.
 */
import { addDays, diffDays } from './dates.js';

export type BleedingType = 'NONE' | 'SPOTTING' | 'LIGHT' | 'MODERATE' | 'HEAVY';
export type SensationType = 'DRY' | 'MOIST' | 'WET' | 'SLIPPERY';
export type MucusType = 'NONE' | 'STICKY' | 'CREAMY' | 'CLOUDY_STRETCHY' | 'CLEAR_STRETCHY';

export interface ObservationInput {
  date: string;
  bleeding: BleedingType;
  sensation: SensationType;
  mucus: MucusType;
  peak: boolean;
  intercourse: boolean;
  notes?: string | null;
}

export type Stamp = 'RED' | 'SPOTTING' | 'GREEN' | 'WHITE' | 'YELLOW' | 'NONE';
export type Fertility = 'MENSTRUATION' | 'DRY' | 'POSSIBLY_FERTILE' | 'FERTILE' | 'INFERTILE' | 'UNKNOWN';
export type Phase = 'MENSTRUAL' | 'PRE_PEAK' | 'PEAK' | 'POST_PEAK';

export interface CycleDay {
  date: string;
  dayOfCycle: number;
  observation: ObservationInput | null;
  stamp: Stamp;
  fertility: Fertility;
  phase: Phase;
  isPeak: boolean;
  /** 1, 2 or 3 for the three days following the Peak. */
  peakCount: number | null;
}

export interface Cycle {
  index: number;
  startDate: string;
  endDate: string;
  length: number;
  /** True when the cycle did not start with a menstruation we know of. */
  incompleteStart: boolean;
  isCurrent: boolean;
  peakDate: string | null;
  peakDay: number | null;
  peakSource: 'MANUAL' | 'AUTO' | null;
  /** Length of the post-peak (luteal) phase, only for finished cycles. */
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

export const isMenstrual = (b: BleedingType) => b === 'LIGHT' || b === 'MODERATE' || b === 'HEAVY';

/** Highest fertility characteristic: slippery sensation or clear stretchy mucus. */
export const isPeakType = (o: ObservationInput) => o.sensation === 'SLIPPERY' || o.mucus === 'CLEAR_STRETCHY';

/** Any change from "dry and nothing seen". */
export const hasMucusSign = (o: ObservationInput) => o.sensation !== 'DRY' || o.mucus !== 'NONE';

function detectPeak(days: { date: string; observation: ObservationInput | null }[]) {
  const manual = days.filter((d) => d.observation?.peak).at(-1);
  if (manual) return { date: manual.date, source: 'MANUAL' as const };

  // Automatic: last peak-type day that is followed by at least one observed non-peak-type day.
  for (let i = days.length - 1; i >= 0; i--) {
    const obs = days[i]!.observation;
    if (!obs || !isPeakType(obs) || isMenstrual(obs.bleeding)) continue;
    const next = days.slice(i + 1).find((d) => d.observation);
    if (next?.observation && !isPeakType(next.observation)) {
      return { date: days[i]!.date, source: 'AUTO' as const };
    }
  }
  return null;
}

function classify(obs: ObservationInput | null, offsetFromPeak: number | null): Pick<CycleDay, 'stamp' | 'fertility' | 'phase'> {
  const afterFertileWindow = offsetFromPeak !== null && offsetFromPeak > 3;
  const inPeakWindow = offsetFromPeak !== null && offsetFromPeak >= 0 && offsetFromPeak <= 3;
  const phase: Phase = inPeakWindow ? 'PEAK' : afterFertileWindow ? 'POST_PEAK' : 'PRE_PEAK';

  if (!obs) {
    return { stamp: 'NONE', fertility: inPeakWindow ? 'FERTILE' : 'UNKNOWN', phase };
  }
  if (isMenstrual(obs.bleeding)) {
    return { stamp: 'RED', fertility: 'MENSTRUATION', phase: afterFertileWindow ? 'POST_PEAK' : 'MENSTRUAL' };
  }
  if (inPeakWindow) return { stamp: 'WHITE', fertility: 'FERTILE', phase };
  if (obs.bleeding === 'SPOTTING') {
    return { stamp: 'SPOTTING', fertility: afterFertileWindow ? 'INFERTILE' : 'POSSIBLY_FERTILE', phase };
  }
  if (afterFertileWindow) {
    return { stamp: hasMucusSign(obs) ? 'YELLOW' : 'GREEN', fertility: 'INFERTILE', phase };
  }
  if (isPeakType(obs)) return { stamp: 'WHITE', fertility: 'FERTILE', phase };
  if (hasMucusSign(obs)) return { stamp: 'WHITE', fertility: 'POSSIBLY_FERTILE', phase };
  return { stamp: 'GREEN', fertility: 'DRY', phase };
}

/** Splits observations into cycles. A cycle starts with the first day of a menstrual bleed. */
export function buildCycles(input: ObservationInput[], today: string): Cycle[] {
  if (input.length === 0) return [];
  const observations = [...input].sort((a, b) => a.date.localeCompare(b.date));
  const byDate = new Map(observations.map((o) => [o.date, o]));

  const starts: { date: string; incomplete: boolean }[] = [];
  for (const o of observations) {
    if (!isMenstrual(o.bleeding)) continue;
    const prev = byDate.get(addDays(o.date, -1));
    if (!prev || !isMenstrual(prev.bleeding)) starts.push({ date: o.date, incomplete: false });
  }
  const first = observations[0]!;
  if (starts.length === 0 || starts[0]!.date > first.date) starts.unshift({ date: first.date, incomplete: true });

  const lastObservation = observations.at(-1)!.date;
  return starts.map((start, index) => {
    const next = starts[index + 1];
    const isCurrent = !next;
    const endDate = next
      ? addDays(next.date, -1)
      : today > lastObservation && today >= start.date
        ? today
        : lastObservation;
    const length = diffDays(endDate, start.date) + 1;

    const raw = Array.from({ length }, (_, i) => {
      const date = addDays(start.date, i);
      return { date, observation: byDate.get(date) ?? null };
    });
    const peak = detectPeak(raw);

    const days: CycleDay[] = raw.map((d, i) => {
      const offset = peak ? diffDays(d.date, peak.date) : null;
      return {
        date: d.date,
        dayOfCycle: i + 1,
        observation: d.observation,
        ...classify(d.observation, offset),
        isPeak: offset === 0,
        peakCount: offset !== null && offset >= 1 && offset <= 3 ? offset : null,
      };
    });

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
      days,
    };
  });
}

const avg = (values: number[]) =>
  values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : null;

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
