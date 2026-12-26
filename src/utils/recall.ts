import type { Memory, Message } from '../types';

const stop = new Set('the and for with this that what how you are my to is in of a an me it do can mala kay kar aahe ahe cha che chi ani var madhe आहे आणि मला काय कर'.split(' '));
function terms(text: string) {
  return new Set((text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [])
    .filter(t => t.length > 1 && !stop.has(t)));
}

export function sensitive(text: string) {
  return /gsk_|sk-[a-z0-9_-]{12,}|gh[pousr]_|bearer\s|api[ _-]?key|pass(word|code)|secret|token|private.key|otp|\bpin\b|cvv|पासवर्ड|गुप्तशब्द|(?:\d[ -]?){10,}|[a-z0-9_+/-]{32,}/i.test(text);
}

export function validFact(m: Memory) {
  return /^[\w-]{1,40}$/.test(m.category) && /^[\w-]{1,60}$/.test(m.key)
    && m.value.trim().length > 0 && m.value.length <= 240 && !/[\r\n]/.test(m.value)
    && !sensitive(m.category + ' ' + m.key + ' ' + m.value);
}

export function indexFacts(rows: Memory[]) {
  const index = new Map<string, Memory[]>();
  const profile: Memory[] = [];
  for (const m of rows) {
    if (!validFact(m)) continue;
    if (/^(name|language|preferred_language|response_style)$/i.test(m.key)) profile.push(m);
    for (const word of terms(m.category + ' ' + m.key + ' ' + m.value)) {
      const bucket = index.get(word) || [];
      bucket.push(m);
      index.set(word, bucket);
    }
  }
  return (query: string) => {
    const scores = new Map<Memory, number>();
    profile.slice(0, 4).forEach(m => scores.set(m, 0.5));
    for (const word of [...terms(query)].slice(0, 60)) {
      const matches = index.get(word) || [];
      for (const m of matches) scores.set(m, (scores.get(m) || 0) + 1 + Math.log((1 + rows.length)/(1 + matches.length)));
    }
    const selected: string[] = [];
    const seen = new Set<string>();
    for (const [m] of [...scores].sort(([a,x],[b,y]) => y-x || b.createdAt-a.createdAt)) {
      const fact = JSON.stringify([m.category, m.key, m.value]);
      if (seen.has(m.value.toLowerCase()) || selected.join('\n').length + fact.length > 850) continue;
      selected.push(fact);
      seen.add(m.value.toLowerCase());
      if (selected.length === 6) break;
    }
    return selected.join('\n');
  };
}

// Extract a small, question-specific recap without an extra model call.
export function recap(older: Message[], query: string) {
  const words = terms(query);
  return older.flatMap((m, i) => {
    const line = m.content.slice(0, 600).split(/[\n।!?]/)[0].trim().slice(0, 155);
    if (!line || sensitive(line) || /data:|^\x60\x60\x60/.test(line)) return [];
    const score = [...terms(line)].filter(t => words.has(t)).length;
    return [{i, score, text: m.role + ' — ' + line}];
  }).sort((a,b) => b.score-a.score || a.i-b.i).slice(0, 5)
    .sort((a,b) => b.i-a.i).map(item => item.text).join('\n');
}
