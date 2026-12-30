import { useSyncExternalStore } from 'react';
import type { BrowserServer } from './server';

/** Lets a visitor kill the worker and see that no alert is lost or repeated. */
export function CrashTest({ server }: { server: BrowserServer }) {
  const result = useSyncExternalStore(server.watch, () => server.crashReport);
  const clips = result ? result.stopped.length : 0;
  return (
    <section className="ask" aria-labelledby="crash-heading">
      <h2 id="crash-heading">Try to break it</h2>
      <p className="hint">Stop the video workers in the middle of their work. They lose their memory, then continue from the last saved point. Frames sent twice are ignored, so no alert is lost or repeated.</p>
      <div><button disabled={result?.down} onClick={() => server.crash()}>{result?.down ? 'Workers are down…' : 'Crash the workers'}</button></div>
      <ul className="sources" aria-live="polite">
        {result?.stopped.map((s) => <li key={s.stream}>{s.stream}: stopped at frame {s.stoppedAt}, last saved point is frame {s.savedAt}.</li>)}
        {result && !result.down && <li>Restarted. {result.repeated} repeated frames were ignored.</li>}
        {result?.checks.map((c) => <li key={c.stream}><strong>{c.stream}: {c.alerts} alerts this round, {c.same ? 'exactly the same as without the crash.' : 'NOT the same as without the crash.'}</strong></li>)}
        {result && !result.down && result.checks.length < clips && <li>Comparing the alerts when the current round ends, in under a minute…</li>}
      </ul>
    </section>
  );
}
