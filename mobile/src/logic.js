// Pure state and selection logic: no DOM, so it can be tested in Node.

export const GENERAL_TOPIC = 'Загальне';

export function dayKey(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function shiftDay(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
}

export function emptyState() {
  return {
    v: 1,
    answers: {}, // id -> { right, wrong, last: 0|1, at }
    days: {}, // 'YYYY-MM-DD' -> [answered, right]
    daily: null, // { day, ids, picks: { id: index } }
    test: null, // unfinished test: { subject, ids, picks, seconds, pos }
    settings: { perSubject: 1, reminder: null, theme: 'auto' },
  };
}

export function loadState(raw) {
  const base = emptyState();
  if (!raw) return base;
  try {
    const saved = JSON.parse(raw);
    return { ...base, ...saved, settings: { ...base.settings, ...saved.settings } };
  } catch {
    return base;
  }
}

export function recordAnswer(state, id, isRight, now = new Date()) {
  const a = state.answers[id] || { right: 0, wrong: 0, last: 0, at: 0 };
  a[isRight ? 'right' : 'wrong'] += 1;
  a.last = isRight ? 1 : 0;
  a.at = now.getTime();
  state.answers[id] = a;
  const day = (state.days[dayKey(now)] ||= [0, 0]);
  day[0] += 1;
  if (isRight) day[1] += 1;
}

export function shuffle(list, random = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** New questions first, then those last answered wrong, then the longest unseen. */
export function pick(questions, state, count, random = Math.random) {
  const rank = (q) => {
    const a = state.answers[q.id];
    if (!a) return 0;
    return a.last ? 2 : 1;
  };
  return shuffle(questions, random)
    .sort((x, y) => rank(x) - rank(y)
      || (rank(x) === 2 ? state.answers[x.id].at - state.answers[y.id].at : 0))
    .slice(0, count);
}

/** Today's set: the same number from every subject. Kept until the day changes. */
export function ensureDaily(state, subjects, { now = new Date(), online = true, random = Math.random } = {}) {
  const day = dayKey(now);
  const known = new Set(subjects.flatMap((s) => s.questions.map((q) => q.id)));
  if (state.daily?.day === day && state.daily.ids.every((id) => known.has(id))) return state.daily;
  const ids = subjects.flatMap((s) => {
    const pool = online ? s.questions : s.questions.filter((q) => !q.image);
    return pick(pool, state, state.settings.perSubject, random).map((q) => q.id);
  });
  state.daily = { day, ids, picks: {} };
  return state.daily;
}

export function streak(state, now = new Date()) {
  let d = state.days[dayKey(now)] ? now : shiftDay(now, -1);
  let n = 0;
  while (state.days[dayKey(d)]) {
    n += 1;
    d = shiftDay(d, -1);
  }
  return n;
}

export function mistakes(questions, state) {
  return questions
    .filter((q) => state.answers[q.id]?.last === 0)
    .sort((x, y) => state.answers[x.id].at - state.answers[y.id].at);
}

export function stats(questions, state) {
  let seen = 0, right = 0, total = 0;
  for (const q of questions) {
    const a = state.answers[q.id];
    if (!a) continue;
    seen += 1;
    right += a.right;
    total += a.right + a.wrong;
  }
  return { seen, size: questions.length, right, total, accuracy: total ? Math.round((right / total) * 100) : null };
}

export function topics(questions, state) {
  const groups = new Map();
  for (const q of questions) {
    if (!groups.has(q.topic)) groups.set(q.topic, []);
    groups.get(q.topic).push(q);
  }
  return [...groups]
    .map(([name, list]) => ({ name, questions: list, ...stats(list, state) }))
    .sort((a, b) => (a.name === GENERAL_TOPIC) - (b.name === GENERAL_TOPIC) || b.size - a.size);
}

/** The topic with the lowest accuracy, once there are enough answers to judge. */
export function weakestTopic(subjects, state, minAnswers = 4) {
  let worst = null;
  for (const s of subjects) {
    for (const t of topics(s.questions, state)) {
      if (t.name === GENERAL_TOPIC || t.total < minAnswers || t.accuracy >= 75) continue;
      if (!worst || t.accuracy < worst.accuracy) worst = { ...t, subject: s };
    }
  }
  return worst;
}

export function plural(n, one, few, many) {
  const d = n % 10, h = n % 100;
  if (d === 1 && h !== 11) return one;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
  return many;
}
