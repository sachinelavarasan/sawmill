/**
 * Offline PDF, Print, and Excel-compatible CSV file sharing for saved Wood In and Wood Out records.
 *
 * Uses `expo-print` (PDF + direct print), `expo-file-system` (CSV with UTF-8 BOM for Excel/Sheets),
 * and `expo-sharing` (native share sheet: WhatsApp, Gmail, Drive, Quick Share, Files, etc.).
 */
import { exportPieceCft, totalCft } from '@timbertrail/shared';
import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { dateOnly, dateTime, int, num3 } from './format';
import { inTotals, outTotals, sizeKeyOf, woodLabel, type WoodInRec, type WoodOutRec } from './mill-store';

export type WoodShareFormat = 'pdf' | 'csv' | 'print';

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function csvCell(value: unknown): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function slugDate(iso: string): string {
  const d = iso.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : 'record';
}

function safeName(part: string): string {
  return part.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'record';
}

function buildHtml(opts: {
  title: string;
  meta: string[];
  kpis: { label: string; value: string }[];
  headers: { label: string; num?: boolean }[];
  rows: { text: string; num?: boolean }[][];
  totalsRow: { text: string; num?: boolean }[];
  footer: string;
}): string {
  const metaHtml = opts.meta.filter(Boolean).map(esc).join(' &middot; ');
  const kpiHtml = opts.kpis
    .map(
      (k) => `<div class="kpi"><div class="kpi-label">${esc(k.label)}</div><div class="kpi-value">${esc(k.value)}</div></div>`,
    )
    .join('');
  const headHtml = opts.headers.map((h) => `<th class="${h.num ? 'num' : ''}">${esc(h.label)}</th>`).join('');
  const bodyHtml = opts.rows
    .map((row) => `<tr>${row.map((c) => `<td class="${c.num ? 'num' : ''}">${esc(c.text)}</td>`).join('')}</tr>`)
    .join('');
  const totalHtml = `<tr class="totals">${opts.totalsRow.map((c) => `<td class="${c.num ? 'num' : ''}">${esc(c.text)}</td>`).join('')}</tr>`;

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      @page { margin: 14mm 12mm; }
      * { box-sizing: border-box; }
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        color: #1A1614;
        margin: 0;
        padding: 0;
        font-size: 11px;
        line-height: 1.35;
      }
      .header {
        background: #082C2B;
        color: #F7F4ED;
        padding: 14px 16px;
        border-bottom: 4px solid #FF8A00;
        border-radius: 6px;
        margin-bottom: 14px;
      }
      .brand { font-size: 12px; font-weight: 800; letter-spacing: 0.4px; margin-bottom: 4px; }
      .brand span { color: #FF8A00; }
      .title { font-size: 19px; font-weight: 700; margin: 0; }
      .meta { font-size: 10px; color: rgba(247, 244, 237, 0.82); margin-top: 4px; }
      .summary { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; }
      .kpi {
        background: #F8F4EE;
        border: 1px solid #E4DCD1;
        border-radius: 6px;
        padding: 9px 14px;
        min-width: 120px;
      }
      .kpi-label { font-size: 9px; text-transform: uppercase; letter-spacing: 0.5px; color: #6B5E53; margin-bottom: 2px; }
      .kpi-value { font-size: 16px; font-weight: 700; color: #082C2B; }
      table { width: 100%; border-collapse: collapse; }
      th {
        background: #103B35;
        color: #F7F4ED;
        text-align: left;
        padding: 7px 9px;
        font-size: 10px;
        font-weight: 600;
      }
      td { padding: 6.5px 9px; border-bottom: 1px solid #EAE3DA; }
      tbody tr:nth-child(even) td { background: #FBF9F6; }
      .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      tr.totals td {
        background: #F1EAE0 !important;
        border-top: 2px solid #082C2B;
        border-bottom: 2px solid #082C2B;
        font-weight: 700;
        color: #082C2B;
      }
      .footer { margin-top: 12px; font-size: 9px; color: #7A6E63; text-align: right; }
    </style>
  </head>
  <body>
    <div class="header">
      <div class="brand">Timber<span>Trail</span></div>
      <h1 class="title">${esc(opts.title)}</h1>
      ${metaHtml ? `<div class="meta">${metaHtml}</div>` : ''}
    </div>
    <div class="summary">${kpiHtml}</div>
    <table>
      <thead><tr>${headHtml}</tr></thead>
      <tbody>
        ${bodyHtml}
        ${totalHtml}
      </tbody>
    </table>
    <div class="footer">${esc(opts.footer)}</div>
  </body>
</html>`;
}

async function writeCsvToCache(filename: string, csv: string): Promise<string> {
  const dir = new Directory(Paths.cache, 'shares');
  dir.create({ idempotent: true });
  const file = new File(dir, filename);
  // UTF-8 BOM ensures Excel and Sheets render Tamil & symbols cleanly.
  file.write('\uFEFF' + csv);
  return file.uri;
}

async function shareFile(uri: string, format: 'pdf' | 'csv', dialogTitle: string) {
  if (!(await Sharing.isAvailableAsync())) return;
  await Sharing.shareAsync(uri, {
    mimeType: format === 'pdf' ? 'application/pdf' : 'text/csv',
    UTI: format === 'pdf' ? 'com.adobe.pdf' : 'public.comma-separated-values-text',
    dialogTitle,
  });
}

function buildWoodInHtml(rec: WoodInRec): { html: string; title: string } {
  const logs = rec.logs.filter((l) => !l.deleted).sort((a, b) => a.no - b.no);
  const totals = inTotals(rec);
  const wood = woodLabel(rec.woodType);
  const title = wood ? `Wood In · ${wood}` : 'Wood In';
  const showBy = logs.some((l) => !!l.by);
  const avg = totals.logs > 0 ? totals.cft / totals.logs : 0;

  const html = buildHtml({
    title,
    meta: [rec.code ?? '', dateTime(rec.arrivalAt), rec.createdByName].filter(Boolean),
    kpis: [
      { label: 'Logs', value: int(totals.logs) },
      { label: 'Total CFT', value: num3(totals.cft) },
      { label: 'Avg / Log', value: num3(avg) },
    ],
    headers: [
      { label: '#', num: true },
      { label: 'Length (ft)', num: true },
      { label: 'Girth (in)', num: true },
      { label: 'CFT', num: true },
      ...(showBy ? [{ label: 'Measured by' }] : []),
    ],
    rows: logs.map((l) => [
      { text: String(l.no), num: true },
      { text: String(l.lengthFt), num: true },
      { text: String(l.girthIn), num: true },
      { text: num3(l.cft), num: true },
      ...(showBy ? [{ text: l.by ?? '' }] : []),
    ]),
    totalsRow: [
      { text: 'Total' },
      { text: '' },
      { text: '' },
      { text: num3(totals.cft), num: true },
      ...(showBy ? [{ text: '' }] : []),
    ],
    footer: `Formula: L × G × G ÷ 2304 · ${int(totals.logs)} logs · Generated ${dateTime(new Date().toISOString())}`,
  });
  return { html, title };
}

function buildWoodOutHtml(rec: WoodOutRec): { html: string; title: string; sizes: { t: number; w: number; l: number; pieces: number }[]; totals: { pieces: number; cft: number } } {
  const bySize = new Map<string, { t: number; w: number; l: number; pieces: number }>();
  for (const x of rec.lines) {
    const k = sizeKeyOf(x.t, x.w, x.l);
    const s = bySize.get(k) ?? { t: x.t, w: x.w, l: x.l, pieces: 0 };
    s.pieces += x.pieces;
    bySize.set(k, s);
  }
  const sizes = [...bySize.values()];
  const totals = outTotals(rec);
  const wood = woodLabel(rec.woodType);
  const title = wood ? `Wood Out · ${wood}` : 'Wood Out';
  const loads = [...new Set(rec.lines.map((x) => x.loadCode).filter(Boolean))];

  const html = buildHtml({
    title,
    meta: [rec.code ?? '', dateOnly(rec.exportDate), rec.createdByName, loads.length ? `From: ${loads.join(', ')}` : ''].filter(Boolean),
    kpis: [
      { label: 'Pieces', value: int(totals.pieces) },
      { label: 'Total CFT', value: num3(totals.cft) },
    ],
    headers: [
      { label: 'Thickness (in)', num: true },
      { label: 'Width (in)', num: true },
      { label: 'Length (ft)', num: true },
      { label: 'Pieces', num: true },
      { label: 'CFT', num: true },
    ],
    rows: sizes.map((s) => [
      { text: String(s.t), num: true },
      { text: String(s.w), num: true },
      { text: String(s.l), num: true },
      { text: int(s.pieces), num: true },
      { text: num3(totalCft([exportPieceCft(s.t, s.w, s.l, s.pieces)])), num: true },
    ]),
    totalsRow: [
      { text: 'Total' },
      { text: '' },
      { text: '' },
      { text: int(totals.pieces), num: true },
      { text: num3(totals.cft), num: true },
    ],
    footer: `${int(sizes.length)} sizes · ${int(totals.pieces)} pieces · Generated ${dateTime(new Date().toISOString())}`,
  });
  return { html, title, sizes, totals };
}

/** Share or print a saved Wood In load (log measurements). */
export async function shareWoodInFile(rec: WoodInRec, format: WoodShareFormat) {
  if (format === 'csv') {
    const logs = rec.logs.filter((l) => !l.deleted).sort((a, b) => a.no - b.no);
    const totals = inTotals(rec);
    const wood = woodLabel(rec.woodType);
    const title = wood ? `Wood In · ${wood}` : 'Wood In';
    const showBy = logs.some((l) => !!l.by);
    const baseName = `wood-in-${safeName(rec.code ?? rec.ref.slice(0, 8))}-${slugDate(rec.arrivalAt)}`;
    const header = ['Log #', 'Length (ft)', 'Girth (in)', 'CFT', ...(showBy ? ['Measured By'] : [])];
    const dataRows = logs.map((l) => [l.no, l.lengthFt, l.girthIn, num3(l.cft), ...(showBy ? [l.by ?? ''] : [])]);
    const totalRow = ['Total', '', '', num3(totals.cft), ...(showBy ? [''] : [])];
    const csv = [
      [title, dateTime(rec.arrivalAt), rec.code ?? ''].filter(Boolean).map(csvCell).join(','),
      header.map(csvCell).join(','),
      ...dataRows.map((r) => r.map(csvCell).join(',')),
      totalRow.map(csvCell).join(','),
    ].join('\r\n');
    const uri = await writeCsvToCache(`${baseName}.csv`, csv);
    await shareFile(uri, 'csv', title);
    return;
  }

  const { html, title } = buildWoodInHtml(rec);
  if (format === 'print') {
    await Print.printAsync({ html });
    return;
  }
  const { uri } = await Print.printToFileAsync({ html, base64: false });
  await shareFile(uri, 'pdf', title);
}

/** Share or print a saved Wood Out load (grouped by size). */
export async function shareWoodOutFile(rec: WoodOutRec, format: WoodShareFormat) {
  const { html, title, sizes, totals } = buildWoodOutHtml(rec);

  if (format === 'csv') {
    const baseName = `wood-out-${safeName(rec.code ?? rec.ref.slice(0, 8))}-${slugDate(rec.exportDate)}`;
    const header = ['Thickness (in)', 'Width (in)', 'Length (ft)', 'Pieces', 'CFT'];
    const dataRows = sizes.map((s) => [s.t, s.w, s.l, s.pieces, num3(totalCft([exportPieceCft(s.t, s.w, s.l, s.pieces)]))]);
    const totalRow = ['Total', '', '', totals.pieces, num3(totals.cft)];
    const csv = [
      [title, dateOnly(rec.exportDate), rec.code ?? ''].filter(Boolean).map(csvCell).join(','),
      header.map(csvCell).join(','),
      ...dataRows.map((r) => r.map(csvCell).join(',')),
      totalRow.map(csvCell).join(','),
    ].join('\r\n');
    const uri = await writeCsvToCache(`${baseName}.csv`, csv);
    await shareFile(uri, 'csv', title);
    return;
  }

  if (format === 'print') {
    await Print.printAsync({ html });
    return;
  }
  const { uri } = await Print.printToFileAsync({ html, base64: false });
  await shareFile(uri, 'pdf', title);
}
