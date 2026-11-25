import { describe, expect, it } from 'vitest';
import { buildCycles, computeStats, type ObservationInput } from '../src/domain/billings.js';
import { addDays } from '../src/domain/dates.js';

type Partial = Pick<ObservationInput, 'bleeding' | 'sensation' | 'mucus'> & { peak?: boolean };
const R: Partial = { bleeding: 'MODERATE', sensation: 'WET', mucus: 'NONE' };
const D: Partial = { bleeding: 'NONE', sensation: 'DRY', mucus: 'NONE' };
const M: Partial = { bleeding: 'NONE', sensation: 'MOIST', mucus: 'STICKY' };
const P: Partial = { bleeding: 'NONE', sensation: 'SLIPPERY', mucus: 'CLEAR_STRETCHY' };
const S: Partial = { bleeding: 'SPOTTING', sensation: 'DRY', mucus: 'NONE' };

function series(start: string, days: Partial[]): ObservationInput[] {
  return days.map((d, i) => ({ date: addDays(start, i), intercourse: false, peak: false, ...d }));
}

describe('buildCycles', () => {
  it('returns nothing without observations', () => {
    expect(buildCycles([], '2026-01-01')).toEqual([]);
  });

  it('splits cycles at the first day of menstrual bleeding', () => {
    const obs = series('2026-01-01', [R, R, R, D, D, M, P, P, M, D, D, D, D, R, R, D]);
    const cycles = buildCycles(obs, '2026-01-16');
    expect(cycles).toHaveLength(2);
    expect(cycles[0]).toMatchObject({ startDate: '2026-01-01', endDate: '2026-01-13', length: 13, isCurrent: false });
    expect(cycles[1]).toMatchObject({ startDate: '2026-01-14', length: 3, isCurrent: true });
  });

  it('detects the Peak as the last peak-type day followed by a change', () => {
    const obs = series('2026-01-01', [R, R, D, M, P, P, M, D, D, D]);
    const [cycle] = buildCycles(obs, '2026-01-10');
    expect(cycle!.peakDate).toBe('2026-01-06');
    expect(cycle!.peakDay).toBe(6);
    expect(cycle!.peakSource).toBe('AUTO');
    const stamps = cycle!.days.map((d) => d.stamp);
    expect(stamps).toEqual(['RED', 'RED', 'GREEN', 'WHITE', 'WHITE', 'WHITE', 'YELLOW', 'GREEN', 'GREEN', 'GREEN']);
    expect(cycle!.days.map((d) => d.symbol)).toEqual(['BLEEDING', 'BLEEDING', 'DRY', 'FERTILE', 'FERTILE', 'PEAK', 'PEAK_DISCHARGE_1', 'PEAK_DRY_2', 'PEAK_DRY_3', 'DRY']);
    expect(cycle!.days.map((d) => d.peakCount)).toEqual([null, null, null, null, null, null, 1, 2, 3, null]);
    expect(cycle!.days[9]!.fertility).toBe('INFERTILE');
    expect(cycle!.days[2]!.fertility).toBe('BIP');
    expect(cycle!.days[3]!.fertility).toBe('POSSIBLY_FERTILE');
    expect(cycle!.days[4]!.fertility).toBe('FERTILE');
  });

  it('does not confirm a Peak while the peak-type mucus continues', () => {
    const obs = series('2026-01-01', [R, D, M, P, P]);
    const [cycle] = buildCycles(obs, '2026-01-05');
    expect(cycle!.peakDate).toBeNull();
    expect(cycle!.days.at(-1)!.fertility).toBe('FERTILE');
  });

  it('prefers a Peak marked manually by the user', () => {
    const obs = series('2026-01-01', [R, D, P, { ...P, peak: true }, P, M, D]);
    const [cycle] = buildCycles(obs, '2026-01-07');
    expect(cycle!.peakDate).toBe('2026-01-04');
    expect(cycle!.peakSource).toBe('MANUAL');
  });

  it('uses YELLOW for post-peak discharge and handles spotting', () => {
    const obs = series('2026-01-01', [R, S, P, D, D, D, D, M, S]);
    const [cycle] = buildCycles(obs, '2026-01-09');
    expect(cycle!.days[1]).toMatchObject({ stamp: 'SPOTTING', fertility: 'POSSIBLY_FERTILE' });
    expect(cycle!.days[7]).toMatchObject({ stamp: 'YELLOW', fertility: 'INFERTILE' });
    expect(cycle!.days[8]).toMatchObject({ stamp: 'SPOTTING', fertility: 'INFERTILE' });
  });

  it('fills days without observation and extends the current cycle to today', () => {
    const obs = series('2026-01-01', [R, R]);
    const [cycle] = buildCycles(obs, '2026-01-05');
    expect(cycle!.length).toBe(5);
    expect(cycle!.days[4]).toMatchObject({ stamp: 'NONE', fertility: 'UNKNOWN', observation: null });
  });

  it('marks a first cycle without known menstruation as incomplete', () => {
    const obs = series('2026-01-01', [D, M, R]);
    const cycles = buildCycles(obs, '2026-01-03');
    expect(cycles[0]).toMatchObject({ incompleteStart: true, length: 2 });
    expect(cycles[1]).toMatchObject({ incompleteStart: false, startDate: '2026-01-03' });
  });
});

describe('computeStats', () => {
  it('averages only complete cycles', () => {
    const c1 = [R, R, D, M, P, M, D, D, D, D, D, D];
    const c2 = [R, R, D, D, M, P, P, M, D, D, D, D, D, D];
    const obs = series('2026-01-01', [D, ...c1, ...c2, R]);
    const stats = computeStats(buildCycles(obs, '2026-01-28'));
    expect(stats.completedCycles).toBe(2);
    expect(stats.averageLength).toBe(13);
    expect(stats.shortestLength).toBe(12);
    expect(stats.longestLength).toBe(14);
    expect(stats.averagePeakDay).toBe(6);
  });
});
