import { type FormEvent, useState } from 'react';
import { type Answer, client } from './api';

const PERIODS = [[24, 'Last 24 hours'], [168, 'Last 7 days'], [720, 'Last 30 days']] as const;

/** Questions about past alerts, answered by a language model on our own server. */
export function Ask({ stream, note = 'The sentence above is written by a small AI model and can be wrong.' }: { stream: string; note?: string }) {
  const [answer, setAnswer] = useState<Answer>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(''); setAnswer(undefined);
    try {
      setAnswer(await client.post<Answer>('/ask', {
        question: String(form.get('question')), hours: Number(form.get('hours')), ...(form.get('only') && { stream }),
      }));
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  return (
    <section className="ask">
      <h2>Ask about past alerts</h2>
      <form className="filters" onSubmit={(e) => void submit(e)}>
        <input name="question" type="search" aria-label="Question" placeholder="Which zone had the most serious alerts?" minLength={3} maxLength={300} required />
        <select name="hours" aria-label="Period">{PERIODS.map(([hours, label]) => <option key={hours} value={hours}>{label}</option>)}</select>
        {stream && <label><input type="checkbox" name="only" /> Only {stream}</label>}
        <button disabled={busy}>{busy ? 'Thinking…' : 'Ask'}</button>
      </form>
      <div aria-live="polite">
        {error && <p role="alert" className="error">{error}</p>}
        {answer && (
          <>
            <p>{answer.answer}</p>
            <p className="hint">Exact count for this period: {answer.facts.total} alerts, {answer.facts.open} not acknowledged{answer.facts.byZone.length > 0 && `; ${answer.facts.byZone.map((z) => `${z.zone} ${z.count} (${z.serious} serious)`).join(', ')}`}. {note}</p>
            {answer.sources.length > 0 && <ul className="sources" aria-label="Related alerts">{answer.sources.map((s) => <li key={s.id}>[{s.id}] {s.text}</li>)}</ul>}
          </>
        )}
      </div>
    </section>
  );
}
