import { useSyncExternalStore } from 'react';
import type { BrowserServer, Check } from './server';

const outcome = (c: Check): string => 'skipped' in c ? `comparison skipped, because ${c.skipped}. Try again.`
  : `${c.alerts} alerts. ${c.same ? 'Same alert summaries as an undisturbed round.' : 'NOT the same alert summaries as an undisturbed round.'}`;

/** Lets a visitor interrupt the replay and compare its alerts with an undisturbed round. */
export function CrashTest({ server }: { server: BrowserServer }) {
  const result = useSyncExternalStore(server.watch, () => server.crashReport);
  const clips = result ? result.stopped.length : 0;
  return (
    <section className="ask" aria-labelledby="crash-heading">
      <h2 id="crash-heading">Simulate a replay interruption</h2>
      <p className="hint">This clears the memory of both video workers in the middle of a round, inside this tab. They continue from the last saved point, and frames sent twice are ignored. When the round ends, its alerts are compared with an undisturbed round.</p>
      <div><button disabled={result?.down} onClick={() => server.crash()}>{result?.down ? 'Workers are down…' : 'Interrupt the workers'}</button></div>
      <ul className="sources" aria-live="polite">
        {result?.stopped.map((s) => <li key={s.stream}>{s.stream}: stopped at frame {s.stoppedAt}, last saved point is frame {s.savedAt}.</li>)}
        {result && !result.down && <li>Restarted. {result.repeated} repeated frames were ignored.</li>}
        {result?.checks.map((c) => <li key={c.stream}><strong>{c.stream}: {outcome(c)}</strong></li>)}
        {result && !result.down && result.checks.length < clips && <li>Comparing the alerts when the current round ends, in under a minute…</li>}
      </ul>
    </section>
  );
}
