import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import { Alerts } from './Alerts';
import { type AlertEvent, client, type Detections, type User, type Zone } from './api';
import { Ask } from './Ask';
import { FrameBuffer } from './frames';
import { Hourly } from './Hourly';
import { LiveView } from './LiveView';
import { MapView } from './MapView';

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
      <form onSubmit={(e) => void submit(e)}>
        <h1>SentryStream</h1>
        <label>Username<input name="username" autoComplete="username" required autoFocus /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <button disabled={busy}>Log in</button>
      </form>
    </main>
  );
}

function Dashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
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
    // Opens on a camera that has a zone, because that is where alerts come from.
    Promise.all([client.json<string[]>('/streams'), client.json<Zone[]>('/zones')]).then(([names, found]) => {
      setStreams(names); setZones(found);
      setStream((s) => s || names.find((n) => found.some((z) => z.stream === n)) || names[0] || '');
    }).catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!stream) return;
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
        <h1>SentryStream</h1>
        <nav aria-label="Streams">
          {streams.map((s) => <button key={s} aria-pressed={s === stream} onClick={() => setStream(s)}>{s}</button>)}
        </nav>
        <span className={connected ? 'link on' : 'link'}>{connected ? 'Connected' : 'Reconnecting'}</span>
        <span>{user.username}</span>
        <button className="quiet" onClick={onLogout}>Log out</button>
      </header>
      {error && <p role="alert" className="error banner">{error}</p>}
      <main className="dashboard">
        <div className="left">
          <div className="feed">
          {stream ? <LiveView key={stream} stream={stream} buffer={buffer} flagged={flagged} zones={shown} canEdit={user.role === 'admin'} onZonesChanged={loadZones} />
            : <p className="empty">No streams yet. Put .mp4 files in data/videos.</p>}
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
  if (user === undefined) return null;
  if (user === null) return <Login onLogin={setUser} />;
  return <Dashboard user={user} onLogout={() => void client.logout().finally(() => setUser(null))} />;
}
