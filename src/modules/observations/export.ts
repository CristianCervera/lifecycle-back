import { z } from 'zod';
import type { Locale } from '../../db/schema.js';
import { todayIso } from '../../domain/dates.js';
import { buildChartPdf } from '../../lib/chartPdf.js';
import { badRequest } from '../../lib/errors.js';
import { findUserById } from '../auth/service.js';
import { chartMembers } from '../couples/service.js';
import { getCycles } from './service.js';

export const MAX_MONTHS = 24;
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const exportQuerySchema = z.object({ from: month.optional(), to: month.optional() });

const monthIndex = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
const fromIndex = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;

/** Months between from and to (inclusive). Without range: the months spanned by the current cycle. */
export function monthsOf(range: { from?: string; to?: string }, currentCycleStart: string | null, today = todayIso()) {
  const to = range.to ?? (range.from && range.from > today.slice(0, 7) ? range.from : today.slice(0, 7));
  const from = range.from ?? (range.to ? range.to : (currentCycleStart ?? today).slice(0, 7));
  const a = monthIndex(from);
  const b = monthIndex(to);
  if (a > b) throw badRequest('INVALID_RANGE');
  if (b - a + 1 > MAX_MONTHS) throw badRequest('RANGE_TOO_LONG');
  return Array.from({ length: b - a + 1 }, (_, i) => fromIndex(a + i));
}

/** PDF of the chart of `owner`, one page per month. */
export async function chartPdf(owner: string, range: { from?: string; to?: string }, locale: Locale, now = new Date()) {
  const today = todayIso();
  const { cycles, bip } = await getCycles(owner, today);
  const current = cycles.find((c) => c.isCurrent) ?? cycles[0] ?? null;
  const months = monthsOf(range, current?.startDate ?? null, today);
  const people = (await Promise.all((await chartMembers(owner)).map(findUserById))).filter((u) => !!u);
  const name = people.map((u) => `${u.firstName} ${u.lastName}`.trim()).join(locale === 'es' ? ' y ' : ' & ');
  const pdf = await buildChartPdf({ locale, name, months, cycles, bip, generatedAt: now });
  const filename = `${locale === 'es' ? 'grafica' : 'chart'}-${months[0]}${months.length > 1 ? `_${months.at(-1)}` : ''}.pdf`;
  return { pdf: Buffer.from(pdf), filename, pages: months.length };
}
