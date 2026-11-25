import { describe, expect, it } from 'vitest';
import { buildCycles, DRY_BIP, type ObservationInput } from '../src/domain/billings.js';
import { scenarios, STAMP_CODES, toObservations } from './fixtures/billings-scenarios.js';

describe('Billings rules engine', () => {
  for (const s of scenarios) {
    it(s.name, () => {
      const { observations, today } = toObservations(s.days);
      const cycles = buildCycles(observations as ObservationInput[], today, s.bip ?? DRY_BIP);
      if (s.cycles !== undefined) expect(cycles).toHaveLength(s.cycles);
      const days = cycles.flatMap((c) => c.days);
      expect(days.map((d) => d.rule).join(' ')).toBe(s.rules);
      if (s.stamps) expect(days.map((d) => STAMP_CODES[d.stamp]).join(' ')).toBe(s.stamps);
      if (s.symbols) expect(days.map((d) => d.symbol ?? '-').join(' ')).toBe(s.symbols);
      if (s.counts) expect(days.map((d) => (d.changeCount ? String(d.changeCount) : d.peakCount ? `p${d.peakCount}` : '-')).join(' ')).toBe(s.counts);
    });
  }
});
