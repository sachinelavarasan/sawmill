/**
 * Client-side PDF generator for TimberTrail reports (`expo-print`).
 *
 * Works 100% offline from the already-loaded `ReportData` and current search/status filter,
 * styled with the TimberTrail palette (#082C2B deep teal header, #FF8A00 saffron accent).
 */
import * as Print from 'expo-print';
import type { ColType, ReportData } from './types';

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isNumeric(type: ColType): boolean {
  return type === 'int' || type === 'cft' || type === 'money' || type === 'percent';
}

export interface ReportPdfOptions {
  report: ReportData;
  rows: ReportData['rows'];
  formatCell: (value: string | number | null | undefined, type: ColType) => string;
  periodLabel?: string;
  generatedLabel?: string;
  totalLabel?: string;
}

/** Generates a print-ready PDF file in cache and returns its local `file://` URI. */
export async function generateReportPdf({
  report,
  rows,
  formatCell,
  periodLabel,
  generatedLabel,
  totalLabel,
}: ReportPdfOptions): Promise<string> {
  const cols = report.columns;
  const totals = cols.filter((c) => c.total && report.totals[c.key] != null);

  const summaryHtml =
    totals.length > 0
      ? `<div class="summary">${totals
          .map(
            (c) => `
          <div class="kpi">
            <div class="kpi-label">${esc(c.label)}</div>
            <div class="kpi-value">${esc(formatCell(report.totals[c.key], c.type))}</div>
          </div>`,
          )
          .join('')}</div>`
      : '';

  const headHtml = cols
    .map((c) => `<th class="${isNumeric(c.type) ? 'num' : ''}">${esc(c.label)}</th>`)
    .join('');

  const bodyHtml = rows
    .map(
      (row) => `
      <tr>
        ${cols
          .map((c) => `<td class="${isNumeric(c.type) ? 'num' : ''}">${esc(formatCell(row[c.key], c.type))}</td>`)
          .join('')}
      </tr>`,
    )
    .join('');

  const totalsRowHtml =
    totals.length > 0
      ? `<tr class="totals">
          ${cols
            .map((c, idx) => {
              if (c.total && report.totals[c.key] != null) {
                return `<td class="num">${esc(formatCell(report.totals[c.key], c.type))}</td>`;
              }
              return `<td>${idx === 0 ? esc(totalLabel || report.totalLabel || 'Total') : ''}</td>`;
            })
            .join('')}
        </tr>`
      : '';

  const metaParts = [report.millName, periodLabel].filter(Boolean).map(esc).join(' &middot; ');

  const html = `<!doctype html>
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
        font-size: 10px;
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
      .brand {
        font-size: 12px;
        font-weight: 800;
        letter-spacing: 0.4px;
        margin-bottom: 4px;
      }
      .brand span { color: #FF8A00; }
      .title {
        font-size: 18px;
        font-weight: 700;
        margin: 0;
      }
      .meta {
        font-size: 10px;
        color: rgba(247, 244, 237, 0.8);
        margin-top: 4px;
      }
      .summary {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 14px;
      }
      .kpi {
        background: #F8F4EE;
        border: 1px solid #E4DCD1;
        border-radius: 6px;
        padding: 8px 12px;
        min-width: 110px;
      }
      .kpi-label {
        font-size: 8.5px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        color: #6B5E53;
        margin-bottom: 2px;
      }
      .kpi-value {
        font-size: 13px;
        font-weight: 700;
        color: #082C2B;
      }
      table {
        width: 100%;
        border-collapse: collapse;
      }
      th {
        background: #103B35;
        color: #F7F4ED;
        text-align: left;
        padding: 6px 8px;
        font-size: 9px;
        font-weight: 600;
        letter-spacing: 0.2px;
      }
      td {
        padding: 5.5px 8px;
        border-bottom: 1px solid #EAE3DA;
        vertical-align: top;
      }
      tbody tr:nth-child(even) td {
        background: #FBF9F6;
      }
      .num {
        text-align: right;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      tr.totals td {
        background: #F1EAE0 !important;
        border-top: 2px solid #082C2B;
        border-bottom: 2px solid #082C2B;
        font-weight: 700;
        color: #082C2B;
      }
      .footer {
        margin-top: 12px;
        font-size: 8.5px;
        color: #7A6E63;
        text-align: right;
      }
    </style>
  </head>
  <body>
    <div class="header">
      <div class="brand">Timber<span>Trail</span></div>
      <h1 class="title">${esc(report.title)}</h1>
      ${metaParts ? `<div class="meta">${metaParts}</div>` : ''}
    </div>
    ${summaryHtml}
    <table>
      <thead><tr>${headHtml}</tr></thead>
      <tbody>
        ${bodyHtml}
        ${totalsRowHtml}
      </tbody>
    </table>
    <div class="footer">${esc(rows.length)} rows${generatedLabel ? ` &middot; ${esc(generatedLabel)}` : ''}</div>
  </body>
</html>`;

  const { uri } = await Print.printToFileAsync({ html, base64: false });
  return uri;
}
