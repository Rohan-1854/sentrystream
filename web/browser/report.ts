/** Writes a small text-only PDF. The full version makes its report in a background job instead. */
import type { Incident } from '../src/api';

const WIDTH = 595, HEIGHT = 842, MARGIN = 48;
// The built-in PDF fonts cover Latin text only.
const plain = (text: string) => text.replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&');
const time = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

export function report(rows: Incident[], from: Date, to: Date): Blob {
  const pages: string[] = [];
  let y = 0;
  const line = (text: string, size: number, font: 'F1' | 'F2', gap: number, colour = '0 0 0') => {
    if (!pages.length || y < MARGIN + gap) { pages.push(''); y = HEIGHT - MARGIN; }
    y -= gap;
    pages[pages.length - 1] += `BT /${font} ${size} Tf ${colour} rg ${MARGIN} ${y} Td (${plain(text)}) Tj ET\n`;
  };
  const count = (level: string) => rows.filter((r) => r.level === level).length;
  line('SentryStream incidents, browser version', 18, 'F2', 18);
  line(`${time(from.toISOString())} to ${time(to.toISOString())}`, 10, 'F1', 18, '.3 .3 .3');
  line(`${rows.length} incidents: ${count('serious')} serious, ${count('check')} to check, ${count('minor')} minor. ${rows.filter((r) => !r.acknowledgedAt).length} not acknowledged.`, 11, 'F1', 24);
  line('Drawn test clips, not real footage. Positions are simulated.', 9, 'F1', 16, '.3 .3 .3');
  y -= 8;
  for (const r of rows) {
    if (y < MARGIN + 36) y = 0; // keep both lines of an entry together
    line(`#${r.id}  ${r.level}  ${r.class} at ${r.zone}`, 10, 'F2', 18, r.level === 'serious' ? '.7 .15 .12' : '0 0 0');
    line(`${time(r.createdAt)}, ${r.stream}. Score ${r.score}: ${r.signals.map((s) => (s === 'inside' ? 'first seen inside' : s)).join(', ')}. ${r.acknowledgedBy ? 'Seen' : 'Open'}.`, 9, 'F1', 12, '.2 .2 .2');
  }

  const first = 5; // objects 1 to 4 are the catalogue, the page list and the two fonts
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    ...pages.flatMap((page, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${first + i * 2 + 1} 0 R >>`,
      `<< /Length ${page.length} >>\nstream\n${page}endstream`,
    ]),
  ];
  let file = '%PDF-1.4\n';
  const places = objects.map((body, i) => { const at = file.length; file += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return new Blob([file], { type: 'application/pdf' }); // every character is ASCII, so characters and bytes agree
}
