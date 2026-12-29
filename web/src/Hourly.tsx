import { memo, useEffect, useMemo, useState } from 'react';
import { client, type Level } from './api';
import { axisTop, byHour, type Hour, type HourRow, STACK } from './hours';

const NAMES: Record<Level, string> = { serious: 'Serious', check: 'Check', minor: 'Minor' };
const HOURS = 24;
const WIDTH = 1080, HEIGHT = 200, LEFT = 34, BOTTOM = 24, TOP = 12, GAP = 2;
const clock = (date: Date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function column(x: number, y: number, width: number, height: number, rounded: boolean): string {
  const r = rounded ? Math.min(4, height, width / 2) : 0;
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

const Chart = memo(function Chart({ hours }: { hours: Hour[] }) {
  const [active, setActive] = useState<number | null>(null);
  const top = axisTop(Math.max(...hours.map((h) => h.total)));
  const plot = HEIGHT - TOP - BOTTOM;
  const slot = (WIDTH - LEFT) / hours.length;
  const bar = Math.min(24, slot - 6);
  const shown = active === null ? undefined : hours[active];
  return (
    <div className="chart" onPointerLeave={() => setActive(null)}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="group" aria-label={`Alerts per hour, last ${HOURS} hours`}>
        {[0, top / 2, top].map((value) => {
          const y = TOP + plot * (1 - value / top);
          return <g key={value}><line className="grid" x1={LEFT} x2={WIDTH} y1={y} y2={y} /><text x={LEFT - 8} y={y + 4} textAnchor="end">{value.toLocaleString()}</text></g>;
        })}
        {hours.map((hour, index) => {
          const x = LEFT + slot * index + (slot - bar) / 2;
          const present = STACK.filter((level) => hour[level] > 0);
          let floor = TOP + plot;
          return (
            <g key={hour.start.getTime()} tabIndex={0} role="img" className={active === null || active === index ? '' : 'faded'}
              aria-label={`${clock(hour.start)}: ${STACK.map((l) => `${hour[l]} ${NAMES[l].toLowerCase()}`).join(', ')}`}
              onPointerEnter={() => setActive(index)} onFocus={() => setActive(index)} onBlur={() => setActive(null)}>
              <rect className="hit" x={LEFT + slot * index} y={TOP} width={slot} height={plot} />
              {present.map((level, position) => {
                const full = (plot * hour[level]) / top;
                floor -= full;
                const last = position === present.length - 1;
                const height = Math.max(1.5, full - (position === 0 ? 0 : GAP));
                return <path key={level} className={`fill-${level}`} d={column(x, floor, bar, height, last)} />;
              })}
              {index % 4 === 0 && <text x={x + bar / 2} y={HEIGHT - 6} textAnchor="middle">{clock(hour.start)}</text>}
            </g>
          );
        })}
      </svg>
      {shown && active !== null && (
        <div className={active > hours.length / 2 ? 'tip left-side' : 'tip'} style={{ left: `${((LEFT + slot * (active + 0.5)) / WIDTH) * 100}%` }}>
          <strong>{clock(shown.start)}</strong>
          {STACK.map((level) => <span key={level}><i className={`key ${level}`} />{NAMES[level]} <b>{shown[level]}</b></span>)}
        </div>
      )}
    </div>
  );
});

/** Asks for a PDF, waits for the background job, then saves the file. */
function ReportButton() {
  const [state, setState] = useState<'idle' | 'working'>('idle');
  const [error, setError] = useState('');
  const make = async () => {
    setState('working'); setError('');
    try {
      const file = await client.report(HOURS);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = 'sentrystream-incidents.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (e) { setError((e as Error).message); }
    setState('idle');
  };
  return (
    <>
      {error && <span role="alert" className="error">{error}</span>}
      <button className="quiet" disabled={state === 'working'} onClick={() => void make()}>{state === 'working' ? 'Preparing report…' : 'Download report'}</button>
    </>
  );
}

/** `version` changes when a live alert arrives. */
export function Hourly({ version }: { version: number }) {
  const [rows, setRows] = useState<HourRow[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    const load = () => client.json<HourRow[]>(`/incidents/hourly?hours=${HOURS}`)
      .then((found) => { if (current) { setRows(found); setError(''); } }, (e: Error) => { if (current) setError(e.message); });
    const soon = setTimeout(() => void load(), 500); // a burst of alerts causes one reload
    const minute = setInterval(() => void load(), 60_000);
    return () => { current = false; clearTimeout(soon); clearInterval(minute); };
  }, [version]);
  const hours = useMemo(() => byHour(rows ?? []), [rows]);
  const total = hours.reduce((sum, h) => sum + h.total, 0);
  return (
    <section className="hourly">
      <div className="hourly-head"><h2>Alerts per hour, last {HOURS} hours</h2><ReportButton /></div>
      {error && <p role="alert" className="error">{error}</p>}
      {rows && total === 0 && <p className="empty">No alerts in the last {HOURS} hours.</p>}
      {total > 0 && (
        <>
          <ul className="legend">{STACK.map((level) => <li key={level}><i className={`key ${level}`} />{NAMES[level]}</li>)}</ul>
          <Chart hours={hours} />
          <details>
            <summary>Show as a table</summary>
            <table>
              <thead><tr><th scope="col">Hour</th>{STACK.map((l) => <th scope="col" key={l}>{NAMES[l]}</th>)}<th scope="col">Total</th></tr></thead>
              <tbody>{hours.filter((h) => h.total > 0).map((h) => <tr key={h.start.getTime()}><th scope="row">{clock(h.start)}</th>{STACK.map((l) => <td key={l}>{h[l]}</td>)}<td>{h.total}</td></tr>)}</tbody>
            </table>
          </details>
        </>
      )}
    </section>
  );
}
