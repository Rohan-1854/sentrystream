import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { client, newKey, type Incident, type Level, type Search } from './api';

const SIGNALS: Record<string, string> = {
  entered: 'Entered the zone', inside: 'First seen inside the zone', loitering: 'Stayed over 10 seconds', group: 'Three or more nearby', approaching: 'Moving toward the zone',
};
const LEVELS: Record<Level, string> = { serious: 'Serious', check: 'Check', minor: 'Minor' };
const PAGE = 30;

const Row = memo(function Row({ incident, onAcknowledge }: { incident: Incident; onAcknowledge: (id: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <li className={`alert ${incident.level}`}>
      <div className="alert-head">
        <span className="level">{LEVELS[incident.level]}</span>
        <strong>{incident.class} {incident.trackId} at {incident.zone}</strong>
        <time dateTime={incident.createdAt}>{new Date(incident.createdAt).toLocaleTimeString()}</time>
      </div>
      <p>{incident.signals.map((s) => SIGNALS[s] ?? s).join(', ')}. Score {incident.score}.</p>
      <div className="alert-foot">
        <span>{incident.stream}</span>
        {incident.acknowledgedAt ? <span>Seen by {incident.acknowledgedBy}</span> : (
          <button className="quiet" disabled={busy} onClick={() => { setBusy(true); void onAcknowledge(incident.id).finally(() => setBusy(false)); }}>
            Acknowledge
          </button>
        )}
      </div>
    </li>
  );
});

/** `version` changes when a live alert arrives, which reloads the first page. */
export function Alerts({ version }: { version: number }) {
  const [items, setItems] = useState<Incident[]>([]);
  const [text, setText] = useState('');
  const [level, setLevel] = useState<Level | ''>('');
  const [open, setOpen] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const typed = useDeferredValue(text);
  const newest = useRef(0);

  const search = useMemo<Search>(
    () => ({ limit: PAGE, ...(typed && { text: typed }), ...(level && { level }), ...(open && { open: true }) }),
    [typed, level, open],
  );

  useEffect(() => {
    const request = ++newest.current; // an older, slower answer must not replace a newer one
    const timer = setTimeout(() => {
      client.incidents(search).then((found) => {
        if (request !== newest.current) return;
        setItems(found); setMore(found.length === PAGE); setError('');
      }).catch((e: Error) => { if (request === newest.current) setError(e.message); });
    }, 200);
    return () => clearTimeout(timer);
  }, [search, version]);

  const loadMore = async () => {
    const request = newest.current;
    try {
      const found = await client.incidents({ ...search, before: items.at(-1)!.id });
      if (request !== newest.current) return;
      setItems((old) => [...old, ...found]); setMore(found.length === PAGE);
    } catch (e) { setError((e as Error).message); }
  };

  const acknowledge = useCallback(async (id: number) => {
    try {
      const done = await client.post<Incident>(`/incidents/${id}/acknowledge`, {}, { 'idempotency-key': newKey() });
      setItems((old) => old.map((i) => (i.id === id ? done : i))); setError('');
    } catch (e) { setError((e as Error).message); }
  }, []);

  return (
    <section id="alerts" className="alerts" tabIndex={-1} aria-labelledby="alerts-heading">
      <h2 id="alerts-heading">Alerts</h2>
      <div className="filters">
        <input type="search" aria-label="Search by zone or type" placeholder="Zone or type" value={text} onChange={(e) => setText(e.target.value)} maxLength={100} />
        <select aria-label="Level" value={level} onChange={(e) => setLevel(e.target.value as Level | '')}>
          <option value="">All levels</option>
          {Object.entries(LEVELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <label><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Open only</label>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      {items.length === 0 && !error ? <p className="empty">Nothing matches. New alerts appear here by themselves.</p> : (
        <ul>{items.map((i) => <Row key={i.id} incident={i} onAcknowledge={acknowledge} />)}</ul>
      )}
      {more && <button className="quiet" onClick={() => void loadMore()}>Show older</button>}
    </section>
  );
}
