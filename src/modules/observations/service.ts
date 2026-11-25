import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { observations, type Observation } from '../../db/schema.js';
import { buildCycles, computeStats, type ObservationInput, type SymbolCode } from '../../domain/billings.js';
import { addDays, todayIso } from '../../domain/dates.js';
import { getBip } from './charting.js';
import { badRequest, notFound } from '../../lib/errors.js';

export type ObservationData = Omit<ObservationInput, 'date'> & { sensationText?: string | null; mucusText?: string | null };

export type StoredObservation = ObservationInput & { id: string; sensationText: string | null; mucusText: string | null };

export const toObservationInput = (o: Observation): StoredObservation => ({
  id: o.id,
  date: o.date,
  bleeding: o.bleeding,
  sensation: o.sensation,
  mucus: o.mucus,
  peak: o.peak,
  intercourse: o.intercourse,
  notes: o.notes,
  symbol: (o.symbol as SymbolCode | null) ?? null,
  sensationText: o.sensationText,
  mucusText: o.mucusText,
  startsCycle: o.startsCycle,
});

export async function listObservations(userId: string, range: { from?: string; to?: string } = {}) {
  const rows = await db
    .select()
    .from(observations)
    .where(
      and(
        eq(observations.userId, userId),
        range.from ? gte(observations.date, range.from) : undefined,
        range.to ? lte(observations.date, range.to) : undefined,
      ),
    )
    .orderBy(asc(observations.date));
  return rows.map(toObservationInput);
}

export async function upsertObservation(userId: string, date: string, data: ObservationData) {
  // Allow "tomorrow" to absorb timezone differences between client and server.
  if (date > addDays(todayIso(), 1)) throw badRequest('FUTURE_DATE');
  // Choosing the «Peak» symbol marks the day as Peak.
  const values = {
    ...data,
    notes: data.notes?.trim() || null,
    sensationText: data.sensationText?.trim() || null,
    mucusText: data.mucusText?.trim() || null,
    symbol: data.symbol ?? null,
    peak: data.peak || data.symbol === 'PEAK',
  };
  const [row] = await db
    .insert(observations)
    .values({ userId, date, ...values })
    .onConflictDoUpdate({ target: [observations.userId, observations.date], set: values })
    .returning();
  return toObservationInput(row!);
}

export async function deleteObservation(userId: string, date: string) {
  const deleted = await db
    .delete(observations)
    .where(and(eq(observations.userId, userId), eq(observations.date, date)))
    .returning({ id: observations.id });
  if (deleted.length === 0) throw notFound('OBSERVATION_NOT_FOUND');
}

export async function getCycles(userId: string, today = todayIso(), limit?: number) {
  const bip = await getBip(userId);
  const all = buildCycles(await listObservations(userId), today, bip);
  const cycles = all.reverse();
  return { cycles: limit ? cycles.slice(0, limit) : cycles, stats: computeStats(cycles), bip };
}
