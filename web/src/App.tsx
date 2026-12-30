import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import { Alerts } from './Alerts';
import { type AlertEvent, client, type Detections, type User, type Zone } from './api';
import { Ask } from './Ask';
import { FrameBuffer } from './frames';
import { Hourly } from './Hourly';
import { LiveView } from './LiveView';
import { MapView } from './MapView';

function Brand() {
  return <h1><svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round">
    <path d="M3 18V14M9 24V8M15 29V3M21 23V9M27 19V13" />
  </svg>SentryStream</h1>;
}

function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try { onLogin(await client.login(String(form.get('username')), String(form.get('password')))); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <main className="login">
      <div className="signal" aria-hidden="true">
        <svg viewBox="0 0 1200 640" preserveAspectRatio="xMidYMid slice">
          {Array.from({length: 52}, (_, i) => (
            <path key={i} opacity={0.2 + i / 85} d={`M-20 ${320+i*4} C260 ${-180+i*13} 400 ${790-i*12} 730 ${310+i*3} S1100 ${100+i*10} 1240 340`} />
          ))}
        </svg>
      </div>
      <form onSubmit={(e) => void submit(e)}>
        <Brand />
        <p className="hint">Sign in to review replays and alerts.</p>
        <label>Username<input name="username" autoComplete="username" required autoFocus /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <button disabled={busy}>{busy ? 'Signing in...' : 'Log in'}</button>
      </form>
    </main>
  );
}

function Dashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [source, setSource] = useState('');
  const [pending, setPending] = useState(true);
  const [attempt, retry] = useState(0);
  const [streams, setStreams] = useState<string[]>([]);
  const [stream, setStream] = useState('');
  const [zones, setZones] = useState<Zone[]>([]);
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState(0);
  const [flagged, setFlagged] = useState<Set<number>>(new Set());
  const [error, setError] = useState('');
  const buffer = useMemo(() => new FrameBuffer(), [stream]);

  const loadZones = useCallback(() => {
    client.json<Zone[]>('/zones').then(setZones).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    let active = true;
    setPending(true);
    setError('');
    Promise.all([client.request('/streams').then(async response => ({
      names: await response.json() as string[],
      synthetic: response.headers.get('X-Replay-Source') === 'synthetic',
    })), client.json<Zone[]>('/zones')]).then(([{ names, synthetic }, found]) => {
      if (!active) return;
      setSource(synthetic ? 'Synthetic replay' : 'Recorded replay');
      setStreams(names);
      setZones(found);
      setStream(names.find(n => found.some(z => z.stream === n)) || names[0] || '');
    }).catch((e: Error) => {
      if (active) setError(e.message);
    }).finally(() => { if (active) setPending(false); });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    if (!stream) return;
    setConnected(false);
    let run = '';
    setFlagged(new Set());
    const socket = io({ path: '/live', auth: (send) => { client.liveToken().then((token) => send({ token }), () => send({})); } });
    socket.on('ready', () => { setConnected(true); setVersion((v) => v + 1); }); // catches up on anything missed
    socket.on('disconnect', (reason) => {
      setConnected(false);
      if (reason === 'io server disconnect') setTimeout(() => socket.connect(), 1000); // session ended; log in with a new token
    });
    socket.on('detections', (frame: Detections) => {
      if (frame.stream !== stream) return;
      if (frame.run !== run) { run = frame.run; setFlagged(new Set()); }
      buffer.push(frame);
    });
    socket.on('alerts', (alert: AlertEvent) => {
      setVersion((v) => v + 1);
      if (alert.stream === stream) setFlagged((old) => new Set(old).add(alert.trackId));
    });
    return () => { socket.removeAllListeners(); socket.disconnect(); };
  }, [stream, buffer]);

  const shown = useMemo(() => zones.filter((z) => z.stream === stream), [zones, stream]);
  const removeZone = async (id: number) => {
    try { await client.request(`/zones/${id}`, { method: 'DELETE' }); loadZones(); } catch (e) { setError((e as Error).message); }
  };

  return (
    <>
      <header>
        <Brand />
        <nav aria-label="Streams">
          {streams.map((s) => <button key={s} aria-pressed={s === stream} onClick={() => setStream(s)}>{s}</button>)}
        </nav>
        {stream && <span role="status" className={connected ? 'link on' : 'link'}>{connected ? 'Connected' : 'Connecting...'}</span>}
        <a className="jump" href="#alerts">Alerts</a>
        <span>{user.username}</span>
        <button className="quiet" onClick={onLogout}>Log out</button>
      </header>
      {error && <p role="alert" className="error banner">{error}</p>}
      <main className="dashboard">
        <div className="left">
          <div className="feed">
          {stream && <div className="source"><strong>{source}</strong>Simulated positions</div>}
          {stream ? <LiveView key={stream} stream={stream} buffer={buffer} flagged={flagged} zones={shown} canEdit={user.role === 'admin'} onZonesChanged={loadZones} />
            : <div className="empty" role="status">
              {pending ? 'Loading replays...' : <>
                {error ? 'Could not load replays.' : 'No replay clips found.'}
                <button className="quiet" onClick={() => retry(n => n + 1)}>Try again</button>
              </>}
            </div>}
          {shown.length > 0 && (
            <ul className="zones" aria-label="Zones">
              {shown.map((z) => <li key={z.id}>{z.name}{user.role === 'admin' && <button className="quiet" aria-label={`Remove ${z.name}`} onClick={() => void removeZone(z.id)}>Remove</button>}</li>)}
            </ul>
          )}
          </div>
          <MapView buffer={buffer} flagged={flagged} />
          <Hourly version={version} />
          <Ask stream={stream} />
        </div>
        <Alerts version={version} />
      </main>
    </>
  );
}

export function App() {
  const [user, setUser] = useState<User | null>();
  useEffect(() => {
    client.onSignedOut = () => setUser(null);
    client.refresh().then(setUser, () => setUser(null));
  }, []);
  if (user === undefined) return <main className="login" role="status">Opening SentryStream...</main>;
  if (user === null) return <Login onLogin={setUser} />;
  return <Dashboard user={user} onLogout={() => void client.logout().finally(() => setUser(null))} />;
}
