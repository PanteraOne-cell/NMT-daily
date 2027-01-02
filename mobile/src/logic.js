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
    v: 2,
    answers: {}, // id -> { right, wrong, last: 0|1, at, step?, due? }; step and due exist while it is being repeated
    days: {}, // 'YYYY-MM-DD' -> [answered, right]
    daily: null, // { day, ids, picks: { id: index } }
    test: null, // unfinished test, see newTest()
    results: [], // finished NMT simulations: { day, title, parts: [[subject, raw, max]] }
    settings: { perSubject: 1, reminder: null, theme: 'auto' },
  };
}

export function loadState(raw) {
  const base = emptyState();
  if (!raw) return base;
  try {
    const saved = JSON.parse(raw);
    return migrate({ ...base, ...saved, settings: { ...base.settings, ...saved.settings } }, saved.v || 1);
  } catch {
    return base;
  }
}

function migrate(state, from) {
  if (from < 2) {
    for (const a of Object.values(state.answers)) if (a.last === 0) Object.assign(a, { step: 0, due: '' });
    if (state.test) {
      const { subject, ids, picks, seconds, pos } = state.test;
      state.test = { ...newTest('quick', '', [{ parts: [{ subject, ids }], limit: null }]), picks, seconds, pos };
    }
  }
  state.v = 2;
  return state;
}

// ── tasks of every type ───────────────────────────────────────────────────

export function maxScore(q) {
  return { single: 1, match: q.rows?.length, order: 3, triple: 3, three: 3, short: 2 }[q.type];
}

const number = (text) => Number(String(text).replace(',', '.').replace('−', '-').trim() || NaN);

/** Points by the official NMT rules. */
export function score(q, pick) {
  if (pick === undefined || pick === null) return 0;
  const hits = () => q.answer.filter((a, i) => pick[i] === a).length;
  switch (q.type) {
    case 'single': return pick === q.answer ? 1 : 0;
    case 'match':
    case 'triple': return hits();
    case 'three': return q.answer.filter((a) => pick.includes(a)).length;
    case 'order': {
      if (hits() === 4) return 3;
      return (pick[0] === q.answer[0] ? 1 : 0) + (pick[3] === q.answer[3] ? 1 : 0);
    }
    default: return number(pick) === Number(q.answer) ? 2 : 0;
  }
}

export function isComplete(q, pick) {
  if (pick === undefined || pick === null) return false;
  switch (q.type) {
    case 'single': return true;
    case 'three': return pick.length === 3;
    case 'short': return !Number.isNaN(number(pick));
    default: return q.answer.every((_, i) => Number.isInteger(pick[i]));
  }
}

/** The pick after tapping option `i` (in row `row`). Returns undefined for an empty pick. */
export function togglePick(q, pick, i, row) {
  if (q.type === 'single') return pick === i ? undefined : i;
  if (q.type === 'three') {
    const list = pick || [];
    if (list.includes(i)) return list.length > 1 ? list.filter((x) => x !== i) : undefined;
    return list.length < 3 ? [...list, i].sort((a, b) => a - b) : list;
  }
  const next = q.answer.map((_, r) => pick?.[r] ?? null);
  const again = next[row] === i;
  // In matching and ordering each letter is used once, so it moves from another row
  if (q.type !== 'triple') next.forEach((x, r) => { if (x === i) next[r] = null; });
  next[row] = again ? null : i;
  return next.some((x) => x !== null) ? next : undefined;
}

// ── tests ─────────────────────────────────────────────────────────────────

export const BREAK_SECONDS = 20 * 60;

/** phases: [{ parts: [{ subject, ids }], limit: seconds or null }] */
export function newTest(kind, title, phases) {
  return { kind, title, phases, phase: 0, picks: {}, seconds: 0, total: 0, pos: 0, rest: null };
}

export const phaseIds = (test) => test.phases[test.phase].parts.flatMap((p) => p.ids);

const SCALE = {
  ukrainian: [8, 100, 105, 110, 120, 125, 130, 134, 136, 138, 140, 142, 143, 144, 145, 146, 148, 149, 150, 152, 154, 156, 157, 159, 160, 162, 163, 165, 167, 170, 172, 175, 177, 180, 183, 186, 191, 195, 200],
  math: [5, 100, 108, 115, 123, 131, 134, 137, 140, 143, 145, 147, 148, 149, 150, 151, 152, 155, 159, 163, 167, 170, 173, 176, 180, 184, 189, 194, 200],
  history: [9, 100, 105, 110, 115, 120, 125, 130, 132, 134, 136, 138, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 154, 156, 158, 160, 163, 166, 168, 169, 170, 172, 173, 175, 177, 179, 181, 183, 185, 188, 191, 194, 197, 200],
  biology: [7, 100, 107, 114, 119, 124, 128, 131, 134, 136, 138, 140, 142, 144, 145, 146, 147, 148, 149, 150, 151, 152, 154, 156, 158, 160, 162, 164, 166, 168, 170, 172, 175, 177, 179, 182, 185, 188, 192, 196, 200],
}; // first number: the pass threshold; then the 100-200 score for each raw score from it (2026 tables)

/** 100-200 score by the 2026 table, or null below the threshold. */
export function scaled(subject, raw) {
  const [from, ...values] = SCALE[subject];
  return values[raw - from] ?? null;
}

export const SCALE_MAX = Object.fromEntries(Object.entries(SCALE).map(([k, v]) => [k, v[0] + v.length - 2]));

// ── answers and repetition ────────────────────────────────────────────────

/** Days until the next repetition after each right answer. After the last one the question is learned. */
export const REPEAT_DAYS = [1, 3, 7];

export function recordAnswer(state, id, isRight, now = new Date()) {
  const a = state.answers[id] || { right: 0, wrong: 0, last: 0, at: 0 };
  a[isRight ? 'right' : 'wrong'] += 1;
  a.last = isRight ? 1 : 0;
  a.at = now.getTime();
  if (!isRight) {
    a.step = 0;
    a.due = dayKey(now);
  } else if (a.step !== undefined && a.due <= dayKey(now)) {
    if (a.step < REPEAT_DAYS.length) {
      a.due = dayKey(shiftDay(now, REPEAT_DAYS[a.step]));
      a.step += 1;
    } else {
      delete a.step;
      delete a.due;
    }
  }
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

/** New questions first, then those due for repetition, then the longest unseen. */
export function pick(questions, state, count, { now = new Date(), random = Math.random } = {}) {
  const today = dayKey(now);
  const rank = (q) => {
    const a = state.answers[q.id];
    if (!a) return 0;
    return a.step !== undefined && a.due <= today ? 1 : 2;
  };
  return shuffle(questions, random)
    .sort((x, y) => rank(x) - rank(y)
      || (rank(x) === 2 ? state.answers[x.id].at - state.answers[y.id].at : 0))
    .slice(0, count);
}

/** Today's set: the same number from every subject. Kept until the day changes. */
export function ensureDaily(state, subjects, { now = new Date(), usable = () => true, random = Math.random } = {}) {
  const day = dayKey(now);
  const known = new Set(subjects.flatMap((s) => s.questions.map((q) => q.id)));
  if (state.daily?.day === day && state.daily.ids.every((id) => known.has(id))) return state.daily;
  const ids = subjects.flatMap((s) => {
    const pool = s.questions.filter((q) => q.type === 'single' && usable(q));
    return pick(pool, state, state.settings.perSubject, { now, random }).map((q) => q.id);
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

/** Questions to repeat today, oldest first. */
export function dueToday(questions, state, now = new Date()) {
  const today = dayKey(now);
  return questions
    .filter((q) => state.answers[q.id]?.step !== undefined && state.answers[q.id].due <= today)
    .sort((x, y) => state.answers[x.id].at - state.answers[y.id].at);
}

/** Later repetitions: [[day, count], ...] by day. */
export function upcoming(questions, state, now = new Date()) {
  const today = dayKey(now);
  const days = {};
  for (const q of questions) {
    const a = state.answers[q.id];
    if (a?.step !== undefined && a.due > today) days[a.due] = (days[a.due] || 0) + 1;
  }
  return Object.entries(days).sort(([a], [b]) => (a < b ? -1 : 1));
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
