/** Runs in a worker thread: drawing a long PDF would otherwise block the event loop. */
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { finished } from 'node:stream/promises';
import { parentPort, workerData } from 'node:worker_threads';
import PDFDocument from 'pdfkit';

export interface ReportRow {
  id: number; createdAt: string; stream: string; zone: string; class: string; level: string; score: number;
  signals: string[]; acknowledgedBy: string | null;
}
export interface ReportTotals { total: number; serious: number; check: number; minor: number; open: number }
export interface ReportData { path: string; title: string; from: string; to: string; totals: ReportTotals; rows: ReportRow[] }

// The built-in PDF fonts cover Latin text only.
const plain = (text: string) => text.replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
const time = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

async function render({ path, title, from, to, totals, rows }: ReportData): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`; // a stalled job can run twice at once
  try {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: title } });
    const file = createWriteStream(temporary);
    doc.pipe(file);
    doc.font('Helvetica-Bold').fontSize(18).text(title);
    doc.font('Helvetica').fontSize(10).fillColor('#444').text(`${time(from)} to ${time(to)}`).moveDown();
    doc.fillColor('#000').fontSize(11)
      .text(`${totals.total} incidents: ${totals.serious} serious, ${totals.check} to check, ${totals.minor} minor. ${totals.open} not acknowledged.${rows.length < totals.total ? ` Only the newest ${rows.length} are listed.` : ''}`)
      .moveDown();
    for (const row of rows) {
      if (doc.y > doc.page.height - 110) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(10).fillColor(row.level === 'serious' ? '#b3261e' : '#000')
        .text(plain(`#${row.id}  ${row.level}  ${row.class} at ${row.zone}`));
      doc.font('Helvetica').fontSize(9).fillColor('#333')
        .text(plain(`${time(row.createdAt)}, ${row.stream}. Score ${row.score}: ${row.signals.map((s) => (s === 'inside' ? 'first seen inside' : s)).join(', ')}. ${row.acknowledgedBy ? `Seen by ${row.acknowledgedBy}` : 'Open'}.`))
        .moveDown(0.6);
    }
    doc.moveDown().fontSize(8).fillColor('#666').text('Positions are simulated. Boxes come from saved model output, which can be wrong, or from drawn test clips.');
    doc.end();
    await finished(file);
    await rename(temporary, path); // a half-written report is never visible
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

await render(workerData as ReportData);
parentPort?.postMessage('done');
