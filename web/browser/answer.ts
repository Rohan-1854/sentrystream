/** Answers simple questions by counting. The full version has a language model; this one does not pretend to. */
import type { Answer, Incident, Level } from '../src/api';

const LEVELS: [RegExp, Level, string][] = [[/\b(serious|severe|critical)\b/, 'serious', 'serious'], [/\bminor\b/, 'minor', 'minor'], [/\bto check\b|\bcheck level\b/, 'check', 'check-level']];
const KINDS: [RegExp, string][] = [
  [/\b(people|persons?|pedestrians?)\b/, 'person'], [/\bcars?\b/, 'car'], [/\bvans?\b/, 'van'], [/\btrucks?\b/, 'truck'], [/\bbus(es)?\b/, 'bus'],
  [/\bautos?\b|\brickshaws?\b/, 'auto'], [/\b(motors?|motorbikes?|motorcycles?|bikes?)\b/, 'motor'], [/\bbicycles?\b/, 'bicycle'],
];
const HELP = 'This version can only count. Try "How many serious alerts were there?", "Which zone had the most alerts?" or "How many people alerts are open?"';
const alerts = (n: number, kind = '') => `${n} ${kind ? `${kind} ` : ''}alert${n === 1 ? '' : 's'}`;

function top(rows: Incident[], key: (i: Incident) => string): [string, number][] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(key(row), (counts.get(key(row)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export function answer(question: string, rows: Incident[]): Answer {
  const text = question.toLowerCase();
  const level = LEVELS.find(([words]) => words.test(text));
  const kind = KINDS.find(([words]) => words.test(text))?.[1];
  const zone = [...new Set(rows.map((r) => r.zone))].find((z) => text.includes(z.toLowerCase()));
  const unseen = /\b(open|unacknowledged|not acknowledged|unseen)\b/.test(text);
  const chosen = rows.filter((r) => (!level || r.level === level[1]) && (!kind || r.class === kind) && (!zone || r.zone === zone) && (!unseen || !r.acknowledgedAt));
  const label = [unseen && 'open', level?.[2], kind].filter(Boolean).join(' ');

  let sentence = HELP;
  const most = /\b(most|busiest)\b/.test(text);
  const by = /\bzones?\b/.test(text) ? 'zone' : /\b(type|kind|class|object|vehicle)s?\b/.test(text) ? 'type' : null;
  if (most && by) {
    const ranked = top(chosen, (r) => (by === 'zone' ? `${r.zone} on ${r.stream}` : r.class));
    const best = ranked.filter(([, n]) => n === ranked[0]![1]);
    sentence = !ranked.length ? `There were no ${label ? `${label} ` : ''}alerts.`
      : best.length > 1 ? `${best.map(([name]) => name).join(' and ')} are level, with ${alerts(best[0]![1], label)} each.`
        : `${best[0]![0]} had the most, with ${alerts(best[0]![1], label)}.`;
  } else if (/\b(how many|count|number of|total)\b/.test(text)) {
    sentence = `There ${chosen.length === 1 ? 'was' : 'were'} ${alerts(chosen.length, label)}${zone ? ` at ${zone}` : ''}.`;
  }
  const understood = sentence !== HELP;
  const byZone = top(rows, (r) => JSON.stringify([r.zone, r.stream])).map(([key, count]) => {
    const [name, stream] = JSON.parse(key) as [string, string];
    return { zone: name, stream, count, serious: rows.filter((r) => r.zone === name && r.stream === stream && r.level === 'serious').length };
  });
  return {
    answer: sentence,
    facts: { total: rows.length, open: rows.filter((r) => !r.acknowledgedAt).length, byZone },
    sources: understood ? chosen.slice(0, 3).map((r) => ({ id: r.id, text: `${new Date(r.createdAt).toLocaleTimeString()}: ${r.level} alert, ${r.class} at ${r.zone} on ${r.stream}, score ${r.score}` })) : [],
  };
}
