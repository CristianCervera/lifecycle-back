import { PDFDocument, PDFFont, PDFPage, StandardFonts, degrees, rgb, type RGB } from 'pdf-lib';
import type { Locale } from '../db/schema.js';
import { symbolParts, type Bip, type Cycle, type CycleDay, type SymbolCode } from '../domain/billings.js';

/**
 * Billings chart as a PDF: one landscape A4 page per month, one column per day with the
 * date, day of the cycle, the stamp (colour + symbol), the sensation and the appearance.
 */

const hex = (h: string): RGB => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const C = {
  ink: hex('#103242'),
  muted: hex('#5d7380'),
  line: hex('#d5e0e6'),
  brand: hex('#1e536e'),
  accent: hex('#a63f29'),
  red: hex('#d9435a'),
  green: hex('#3d9469'),
  white: hex('#ffffff'),
  whiteLine: hex('#b7c8d0'),
  yellow: hex('#f2c14e'),
  yellowLine: hex('#c9971b'),
  yellowInk: hex('#3d2e00'),
  dot: hex('#1b1b1b'),
  soft: hex('#eef4f7'),
};

// Lucide icons (24×24 viewBox), drawn as SVG paths
const BABY = [
  'M19.38 6.813A9 9 0 0 1 20.8 10.2a2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1',
  'M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5',
];
const HEART = 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z';

const T = {
  es: {
    title: 'Gráfica del Método Billings',
    months: ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'],
    week: ['D', 'L', 'M', 'X', 'J', 'V', 'S'],
    rows: { date: 'Día', cycleDay: 'Día ciclo', stamp: 'Sello', sensation: 'Sensación', mucus: 'Aspecto' },
    cycle: (n: number) => `Ciclo ${n}`,
    bip: (s: string, m: string) => `PBI: ${s} · ${m}`,
    generated: (d: string) => `Generado el ${d} con Lifecycle`,
    page: (a: number, b: number) => `Página ${a} de ${b}`,
    legend: { RED: 'Sangrado', SPOTTING: 'Goteo', GREEN: 'Sequedad', YELLOW: 'Flujo (PBI)', WHITE: 'Fertilidad', PEAK: 'Cúspide', COUNT: '1-2-3 contaje', HEART: 'Relaciones' },
    sensation: { DRY: 'Seca', MOIST: 'Húmeda', WET: 'Mojada', SLIPPERY: 'Resbaladiza' },
    mucus: { NONE: 'Nada', STICKY: 'Pegajoso', CRUMBLY: 'Grumoso', CREAMY: 'Cremoso', CLOUDY: 'Turbio', BLOOD_TINGED: 'Con restos de sangre', CLOUDY_STRETCHY: 'Turbio y elástico', WATERY: 'Líquido', CLEAR: 'Transparente', CLEAR_STRETCHY: 'Transparente y elástico' },
  },
  en: {
    title: 'Billings Method chart',
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    week: ['S', 'M', 'T', 'W', 'T', 'F', 'S'],
    rows: { date: 'Day', cycleDay: 'Cycle day', stamp: 'Stamp', sensation: 'Sensation', mucus: 'Appearance' },
    cycle: (n: number) => `Cycle ${n}`,
    bip: (s: string, m: string) => `BIP: ${s} · ${m}`,
    generated: (d: string) => `Generated on ${d} with Lifecycle`,
    page: (a: number, b: number) => `Page ${a} of ${b}`,
    legend: { RED: 'Bleeding', SPOTTING: 'Spotting', GREEN: 'Dryness', YELLOW: 'Discharge (BIP)', WHITE: 'Fertility', PEAK: 'Peak', COUNT: '1-2-3 count', HEART: 'Intercourse' },
    sensation: { DRY: 'Dry', MOIST: 'Moist', WET: 'Wet', SLIPPERY: 'Slippery' },
    mucus: { NONE: 'Nothing', STICKY: 'Sticky', CRUMBLY: 'Crumbly', CREAMY: 'Creamy', CLOUDY: 'Cloudy', BLOOD_TINGED: 'Blood-tinged', CLOUDY_STRETCHY: 'Cloudy & stretchy', WATERY: 'Watery', CLEAR: 'Clear', CLEAR_STRETCHY: 'Clear & stretchy' },
  },
} as const;

export interface ChartPdfInput {
  locale: Locale;
  name: string;
  /** Months to print, as YYYY-MM (one page each). */
  months: string[];
  cycles: Cycle[];
  bip: Bip;
  generatedAt: Date;
}

/** Standard fonts only encode WinAnsi: anything else (emoji…) becomes «?». */
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const safe = (s: string) =>
  [...s.normalize('NFC').replace(/[\r\n\t]+/g, ' ')]
    .filter((ch) => ch.charCodeAt(0) < 256 || WIN_ANSI_EXTRA.has(ch))
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim();

/** Splits text in lines that fit `width`; the last line ends with «…» if it does not fit. */
function wrap(text: string, font: PDFFont, size: number, width: number, maxLines: number) {
  const words = safe(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const next = current ? `${current} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= width) current = next;
    else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = `${kept[maxLines - 1]}…`;
    while (font.widthOfTextAtSize(last, size) > width && last.length > 2) last = `${last.slice(0, -2)}…`;
    kept[maxLines - 1] = last;
    return kept;
  }
  return lines.map((l) => {
    let out = l;
    while (font.widthOfTextAtSize(out, size) > width && out.length > 2) out = `${out.slice(0, -2)}…`;
    return out;
  });
}

function drawIcon(page: PDFPage, paths: string[], x: number, y: number, size: number, color: RGB, fill?: RGB) {
  // SVG coordinates grow downwards: pdf-lib flips them when drawing at (x, y = top)
  for (const d of paths) page.drawSvgPath(d, { x, y, scale: size / 24, borderColor: color, borderWidth: 2, color: fill });
  if (paths === BABY) {
    const k = size / 24;
    for (const ex of [9, 15]) page.drawCircle({ x: x + ex * k, y: y - 12 * k, size: 1.3 * k, color });
  }
}

function drawStamp(page: PDFPage, day: CycleDay, x: number, y: number, s: number, bold: PDFFont) {
  const code: SymbolCode | null = day.symbol;
  const parts = code
    ? symbolParts(code)
    : { base: day.stamp, baby: (day.stamp === 'WHITE' && !day.peakCount && !day.changeCount) || day.isPeak || !!day.peakCount, peak: day.isPeak, count: day.peakCount ?? day.changeCount ?? null };
  const base = parts.base;
  const fill = { RED: C.red, SPOTTING: parts.baby ? C.white : C.red, GREEN: C.green, YELLOW: C.yellow, WHITE: C.white, NONE: C.white }[base] ?? C.white;
  const border = { RED: C.red, SPOTTING: parts.baby ? C.whiteLine : C.red, GREEN: C.green, YELLOW: C.yellowLine, WHITE: C.whiteLine, NONE: C.line }[base] ?? C.line;
  page.drawRectangle({ x, y, width: s, height: s, color: fill, borderColor: border, borderWidth: 1, borderDashArray: base === 'NONE' ? [2, 2] : undefined });
  if (base === 'SPOTTING') {
    const dot = parts.baby ? C.red : C.dot;
    for (let i = 2.5; i < s; i += 4) for (let j = 2.5; j < s; j += 4) page.drawCircle({ x: x + i, y: y + j, size: 0.7, color: dot });
  }
  const ink = base === 'YELLOW' ? C.yellowInk : base === 'RED' || base === 'GREEN' || (base === 'SPOTTING' && !parts.baby) ? C.white : C.brand;
  const hasExtra = parts.peak || !!parts.count;
  if (parts.baby) {
    const icon = hasExtra ? s * 0.5 : s * 0.62;
    drawIcon(page, BABY, x + (s - icon) / 2, y + s - (hasExtra ? s * 0.08 : (s - icon) / 2), icon, ink);
  }
  if (parts.peak) {
    const k = parts.baby ? s * 0.3 : s * 0.55;
    const cx = x + s / 2;
    const cy = parts.baby ? y + s * 0.2 : y + s / 2;
    page.drawLine({ start: { x: cx - k / 2, y: cy - k / 2 }, end: { x: cx + k / 2, y: cy + k / 2 }, thickness: 1.6, color: C.accent });
    page.drawLine({ start: { x: cx - k / 2, y: cy + k / 2 }, end: { x: cx + k / 2, y: cy - k / 2 }, thickness: 1.6, color: C.accent });
  }
  if (parts.count) {
    const size = parts.baby ? s * 0.32 : s * 0.55;
    const label = String(parts.count);
    const w = bold.widthOfTextAtSize(label, size);
    page.drawText(label, { x: x + (s - w) / 2, y: parts.baby ? y + s * 0.07 : y + (s - size * 0.7) / 2, size, font: bold, color: ink });
  }
  if (day.observation?.intercourse) drawIcon(page, [HEART], x + s - 5, y + s + 4, 8, C.accent, C.accent);
}

export async function buildChartPdf(input: ChartPdfInput): Promise<Uint8Array> {
  const t = T[input.locale];
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${t.title} · ${input.name}`);
  pdf.setAuthor('Lifecycle');
  pdf.setCreator('Lifecycle');
  pdf.setCreationDate(input.generatedAt);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // Day → its cycle
  const byDate = new Map<string, { day: CycleDay; cycle: Cycle }>();
  for (const cycle of input.cycles) for (const day of cycle.days) byDate.set(day.date, { day, cycle });

  const W = 841.89;
  const H = 595.28;
  const M = 28;
  const labelW = 62;
  const generated = input.generatedAt.toISOString().slice(0, 10).split('-').reverse().join('/');

  input.months.forEach((ym, pageIndex) => {
    const page = pdf.addPage([W, H]);
    const [year, month] = ym.split('-').map(Number) as [number, number];
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const colW = (W - 2 * M - labelW) / 31;

    // Header
    page.drawText(safe(t.title), { x: M, y: H - M - 10, size: 9, font: bold, color: C.brand });
    page.drawText(`${t.months[month - 1]} ${year}`, { x: M, y: H - M - 36, size: 24, font: bold, color: C.ink });
    page.drawText(safe(input.name), { x: M, y: H - M - 54, size: 11, font, color: C.muted });
    const bip = safe(t.bip(t.sensation[input.bip.sensation], t.mucus[input.bip.mucus]));
    page.drawText(bip, { x: W - M - font.widthOfTextAtSize(bip, 9), y: H - M - 10, size: 9, font, color: C.muted });

    // Grid
    const rows = [
      { key: 'date', h: 26 },
      { key: 'cycleDay', h: 18 },
      { key: 'stamp', h: 34 },
      { key: 'sensation', h: 150 },
      { key: 'mucus', h: 150 },
    ] as const;
    let top = H - M - 78;
    const gridTop = top;
    const rowY: Record<string, { top: number; h: number }> = {};
    for (const r of rows) {
      rowY[r.key] = { top, h: r.h };
      page.drawText(safe(t.rows[r.key]), { x: M, y: top - (r.key === 'sensation' || r.key === 'mucus' ? 12 : r.h / 2 + 3), size: 8, font: bold, color: C.muted });
      top -= r.h;
      page.drawLine({ start: { x: M, y: top }, end: { x: W - M, y: top }, thickness: 0.5, color: C.line });
    }
    const gridBottom = top;
    page.drawLine({ start: { x: M, y: gridTop }, end: { x: W - M, y: gridTop }, thickness: 0.5, color: C.line });

    for (let d = 1; d <= 31; d++) {
      const x = M + labelW + (d - 1) * colW;
      page.drawLine({ start: { x, y: gridTop }, end: { x, y: gridBottom }, thickness: 0.4, color: C.line });
      if (d > daysInMonth) {
        page.drawRectangle({ x, y: gridBottom, width: colW, height: gridTop - gridBottom, color: C.soft });
        continue;
      }
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const weekday = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
      const cx = x + colW / 2;
      const center = (text: string, y: number, size: number, f: PDFFont, color: RGB) =>
        page.drawText(text, { x: cx - f.widthOfTextAtSize(text, size) / 2, y, size, font: f, color });

      center(String(d), rowY.date!.top - 12, 10, bold, C.ink);
      center(t.week[weekday]!, rowY.date!.top - 22, 6.5, font, C.muted);

      const entry = byDate.get(iso);
      if (!entry) continue;
      const { day, cycle } = entry;
      // A new cycle starts: thick line and its number
      if (day.dayOfCycle === 1) {
        page.drawLine({ start: { x, y: gridTop }, end: { x, y: gridBottom }, thickness: 1.6, color: C.brand });
        page.drawText(t.cycle(cycle.index), { x: x + 2, y: gridTop + 3, size: 7, font: bold, color: C.brand });
      } else if (d === 1) page.drawText(t.cycle(cycle.index), { x: x + 2, y: gridTop + 3, size: 7, font, color: C.muted });
      center(String(day.dayOfCycle), rowY.cycleDay!.top - 12, 8.5, font, C.ink);
      const s = Math.min(colW - 4, 20);
      drawStamp(page, day, cx - s / 2, rowY.stamp!.top - rowY.stamp!.h / 2 - s / 2, s, bold);

      const o = day.observation as (CycleDay['observation'] & { sensationText?: string | null; mucusText?: string | null }) | null;
      if (!o) continue;
      const texts = {
        sensation: o.sensationText?.trim() || t.sensation[o.sensation],
        mucus: o.mucusText?.trim() || t.mucus[o.mucus],
      };
      // Vertical text, as on paper charts (two lines per column)
      for (const key of ['sensation', 'mucus'] as const) {
        const { top: rt, h } = rowY[key]!;
        const size = 7;
        const lines = wrap(texts[key], font, size, h - 10, 2);
        const lineGap = size + 1.5;
        // Rotated text reads bottom-to-top: the first line goes on the left
        const startX = cx - ((lines.length - 1) * lineGap) / 2 + size / 2 - 1.5;
        lines.forEach((line, i) => {
          page.drawText(line, { x: startX + i * lineGap, y: rt - h + 5, size, font, color: C.ink, rotate: degrees(90) });
        });
      }
    }
    page.drawLine({ start: { x: W - M, y: gridTop }, end: { x: W - M, y: gridBottom }, thickness: 0.4, color: C.line });

    // Legend
    let lx = M;
    const ly = gridBottom - 30;
    const legend: [string, CycleDay][] = [
      ['RED', fakeDay('BLEEDING')],
      ['SPOTTING', fakeDay('SPOTTING')],
      ['GREEN', fakeDay('DRY')],
      ['YELLOW', fakeDay('DISCHARGE')],
      ['WHITE', fakeDay('FERTILE')],
      ['PEAK', fakeDay('PEAK')],
      ['COUNT', fakeDay('PEAK_DRY_1')],
      ['HEART', { ...fakeDay('DRY'), observation: { intercourse: true } as CycleDay['observation'] }],
    ];
    for (const [key, d] of legend) {
      drawStamp(page, d, lx, ly, 14, bold);
      const label = safe(t.legend[key as keyof typeof t.legend]);
      page.drawText(label, { x: lx + 19, y: ly + 4, size: 8, font, color: C.ink });
      lx += 19 + font.widthOfTextAtSize(label, 8) + 16;
    }
    // Footer
    page.drawText(safe(t.generated(generated)), { x: M, y: M - 6, size: 7.5, font, color: C.muted });
    const pg = t.page(pageIndex + 1, input.months.length);
    page.drawText(pg, { x: W - M - font.widthOfTextAtSize(pg, 7.5), y: M - 6, size: 7.5, font, color: C.muted });
  });

  return pdf.save();
}

function fakeDay(symbol: SymbolCode): CycleDay {
  return { date: '', dayOfCycle: 0, observation: null, stamp: 'NONE', fertility: 'UNKNOWN', phase: 'PRE_PEAK', rule: 'NONE', symbol, suggestedSymbol: null, isPeak: false, peakCount: null, changeCount: null } as unknown as CycleDay;
}
