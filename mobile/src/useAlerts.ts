import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Vibration } from 'react-native';
import { io } from 'socket.io-client';
import { Outbox } from './outbox';
import type { Incident, Level, Session } from './session';

const SAVED = 'alerts';
const store = { load: () => AsyncStorage.getItem('outbox'), save: (value: string) => AsyncStorage.setItem('outbox', value) };

/** Alerts from the server, with the last list kept on the phone for when there is no signal. */
export function useAlerts(session: Session, open: boolean) {
  const [items, setItems] = useState<Incident[]>([]);
  const [online, setOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(0);
  const newest = useRef(0);
  const outbox = useRef<Outbox>(null);
  outbox.current ??= new Outbox(store, (item) => session.post(`/incidents/${item.incidentId}/acknowledge`, {}, { 'idempotency-key': item.key }), () => Crypto.randomUUID());

  const load = useCallback(async () => {
    const request = ++newest.current; // an older, slower answer must not replace a newer one
    try {
      await outbox.current!.flush();
      const found = await session.incidents(open);
      if (request !== newest.current) return;
      setItems(found); setMore(found.length === 30); setError('');
      if (open) void AsyncStorage.setItem(SAVED, JSON.stringify(found));
    } catch (e) {
      if (request === newest.current) setError((e as Error).name === 'AbortError' || e instanceof TypeError ? 'No connection. Showing the last alerts received.' : (e as Error).message);
    } finally {
      setWaiting(outbox.current!.size);
      if (request === newest.current) setLoading(false);
    }
  }, [session, open]);

  useEffect(() => {
    let current = true;
    void (async () => {
      await outbox.current!.open();
      const saved = await AsyncStorage.getItem(SAVED);
      if (current && saved && open) setItems((now) => (now.length ? now : (JSON.parse(saved) as Incident[])));
      if (current) await load();
    })();
    return () => { current = false; };
  }, [load, open]);

  const latest = useRef(load); // changing tabs must not reconnect
  useEffect(() => { latest.current = load; }, [load]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void latest.current(), 300); }; // a burst of alerts causes one reload
    const socket = io(session.server, {
      path: '/live', transports: ['websocket'],
      auth: (send) => { session.liveToken().then((token) => send({ token, alertsOnly: true }), () => send({})); },
    });
    socket.on('ready', () => { setOnline(true); soon(); }); // catches up on anything missed
    socket.on('disconnect', (reason) => { setOnline(false); if (reason === 'io server disconnect') setTimeout(() => socket.connect(), 1000); });
    socket.on('alerts', (alert: { level: Level }) => { if (alert.level === 'serious') Vibration.vibrate(400); soon(); });
    // Android cuts connections of apps in the background, so close it there and reopen on return.
    const state = AppState.addEventListener('change', (next) => { if (next === 'active') socket.connect(); else if (next === 'background') socket.disconnect(); });
    return () => { clearTimeout(timer); state.remove(); socket.removeAllListeners(); socket.disconnect(); };
  }, [session]);

  const acknowledge = useCallback(async (id: number) => {
    try { await outbox.current!.add(id); } catch (e) { setError(`Could not save your answer: ${(e as Error).message}`); return; }
    setItems((old) => old.map((i) => (i.id === id ? { ...i, acknowledgedAt: new Date().toISOString(), acknowledgedBy: session.user?.username ?? null } : i)));
    setWaiting(outbox.current!.size);
    await load();
  }, [load, session]);

  const loadMore = useCallback(async () => {
    const request = newest.current;
    const last = items.at(-1);
    if (!more || !last) return;
    setMore(false);
    try {
      const found = await session.incidents(open, last.id);
      if (request !== newest.current) return;
      setItems((old) => [...old, ...found]); setMore(found.length === 30);
    } catch (e) { setError((e as Error).message); }
  }, [items, more, open, session]);

  const clear = useCallback(async () => { await outbox.current!.clear(); await AsyncStorage.removeItem(SAVED); }, []);
  return { items, online, loading, error, waiting, load, loadMore, acknowledge, clear };
}
