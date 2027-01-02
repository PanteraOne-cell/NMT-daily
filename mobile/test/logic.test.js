import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  SCALE_MAX, dayKey, dueToday, emptyState, ensureDaily, isComplete, loadState, maxScore, pick, plural, recordAnswer, scaled, score,
  shiftDay, stats, streak, togglePick, upcoming, weakestTopic,
} from '../src/logic.js';
import { renderMath, rich, richHtml } from '../src/richtext.js';

const q = (id, extra = {}) => ({ id, type: 'single', topic: 'Т', text: '', options: ['1', '2'], answer: 0, ...extra });
const now = new Date(2026, 11, 26, 10);

test('daily set takes the same number from each subject and survives a restart', () => {
  const subjects = [
    { key: 'a', questions: [q('a1'), q('a2')] },
    { key: 'b', questions: [q('b1', { image: 'x' }), q('b2')] },
  ];
  const state = emptyState();
  const daily = ensureDaily(state, subjects, { now, usable: (x) => !x.image });
  assert.equal(daily.ids.length, 2);
  assert.equal(daily.ids[1], 'b2'); // offline: no pictures
  const restored = loadState(JSON.stringify(state));
  assert.deepEqual(ensureDaily(restored, subjects, { now }).ids, daily.ids);
  assert.notEqual(ensureDaily(restored, subjects, { now: shiftDay(now, 1) }).day, daily.day);
});

test('pick prefers new questions, then mistakes, then the longest unseen', () => {
  const state = emptyState();
  recordAnswer(state, 'old', true, shiftDay(now, -5));
  recordAnswer(state, 'recent', true, now);
  recordAnswer(state, 'bad', false, now);
  const order = pick(['recent', 'old', 'bad', 'new'].map((id) => q(id)), state, 4, { now }).map((x) => x.id);
  assert.deepEqual(order, ['new', 'bad', 'old', 'recent']);
});

test('a mistake comes back after 1, 3 and 7 days, then is learned', () => {
  const state = emptyState();
  const due = (date) => dueToday([q('a')], state, date).length;
  recordAnswer(state, 'a', false, now);
  assert.equal(due(now), 1);
  let day = now;
  for (const gap of [1, 3, 7]) {
    recordAnswer(state, 'a', true, day);
    assert.equal(due(shiftDay(day, gap - 1)), 0);
    assert.deepEqual(upcoming([q('a')], state, day), [[dayKey(shiftDay(day, gap)), 1]]);
    day = shiftDay(day, gap);
    assert.equal(due(day), 1);
  }
  recordAnswer(state, 'a', true, day);
  assert.equal(due(shiftDay(day, 100)), 0);
  assert.equal(state.answers.a.step, undefined);
});

test('a right answer before the due day does not move the schedule, a wrong one restarts it', () => {
  const state = emptyState();
  recordAnswer(state, 'a', false, now);
  recordAnswer(state, 'a', true, now);
  const { due } = state.answers.a;
  recordAnswer(state, 'a', true, now);
  assert.equal(state.answers.a.due, due);
  recordAnswer(state, 'a', false, now);
  assert.equal(state.answers.a.step, 0);
  recordAnswer(state, 'b', true, now);
  assert.equal(state.answers.b.step, undefined);
});

test('progress from version 1 is kept', () => {
  const old = {
    v: 1,
    answers: { a: { right: 0, wrong: 1, last: 0, at: 5 }, b: { right: 1, wrong: 0, last: 1, at: 6 } },
    days: { '2026-12-26': [2, 1] },
    daily: null,
    test: { subject: 'math', ids: ['a', 'b'], picks: { a: 1 }, seconds: 40, pos: 1 },
    settings: { perSubject: 2, reminder: '18:00', theme: 'dark' },
  };
  const state = loadState(JSON.stringify(old));
  assert.equal(dueToday([q('a'), q('b')], state, now).length, 1);
  assert.deepEqual(state.days, old.days);
  assert.deepEqual(state.settings, old.settings);
  assert.deepEqual(state.test.phases, [{ parts: [{ subject: 'math', ids: ['a', 'b'] }], limit: null }]);
  assert.deepEqual([state.test.picks, state.test.seconds, state.test.pos], [{ a: 1 }, 40, 1]);
  assert.deepEqual(loadState(JSON.stringify(state)), state);
});

test('points follow the NMT rules', () => {
  const match = { type: 'match', rows: ['', '', '', ''], options: Array(5).fill(''), answer: [3, 1, 2, 0] };
  assert.equal(maxScore(match), 4);
  assert.equal(score(match, [3, 1, 0, 2]), 2);
  const order = { type: 'order', answer: [2, 0, 1, 3] };
  assert.equal(score(order, [2, 0, 1, 3]), 3);
  assert.equal(score(order, [2, 1, 0, 3]), 2);
  assert.equal(score(order, [2, 3, 0, 1]), 1);
  assert.equal(score(order, [0, 2, 3, 1]), 0);
  const three = { type: 'three', answer: [0, 3, 5] };
  assert.equal(score(three, [0, 3, 6]), 2);
  assert.equal(score({ type: 'triple', answer: [0, 2, 1] }, [0, 2, 0]), 2);
  const short = { type: 'short', answer: '-3.5' };
  for (const text of ['-3,5', ' -3.50 ', '−3,5']) assert.equal(score(short, text), 2);
  for (const text of ['3,5', '', '-', undefined]) assert.equal(score(short, text), 0);
});

test('tapping options builds the pick', () => {
  const match = { type: 'match', answer: [0, 1, 2] };
  let p = togglePick(match, undefined, 4, 0);
  p = togglePick(match, p, 4, 2); // a letter moves between rows
  assert.deepEqual(p, [null, null, 4]);
  assert.equal(isComplete(match, p), false);
  assert.equal(togglePick(match, p, 4, 2), undefined);
  const triple = { type: 'triple', answer: [0, 0, 0] };
  assert.deepEqual(togglePick(triple, [1, null, null], 1, 1), [1, 1, null]);
  const three = { type: 'three', answer: [0, 1, 2] };
  assert.deepEqual(togglePick(three, [0, 1, 2], 5), [0, 1, 2]);
  assert.deepEqual(togglePick(three, [0, 5], 2), [0, 2, 5]);
});

test('scale table: thresholds and ends', () => {
  assert.deepEqual(SCALE_MAX, { ukrainian: 45, math: 32, history: 54, biology: 46 });
  for (const [subject, from] of Object.entries({ ukrainian: 8, math: 5, history: 9, biology: 7 })) {
    assert.equal(scaled(subject, from - 1), null);
    assert.equal(scaled(subject, from), 100);
    assert.equal(scaled(subject, SCALE_MAX[subject]), 200);
  }
  assert.deepEqual([scaled('ukrainian', 30), scaled('math', 20), scaled('history', 37), scaled('biology', 38)], [159, 152, 163, 175]);
});

test('streak counts back from today, or from yesterday before the first answer', () => {
  const state = emptyState();
  assert.equal(streak(state, now), 0);
  recordAnswer(state, 'a', true, shiftDay(now, -1));
  recordAnswer(state, 'a', true, shiftDay(now, -2));
  assert.equal(streak(state, now), 2);
  recordAnswer(state, 'a', true, now);
  assert.equal(streak(state, now), 3);
  assert.equal(dayKey(now), '2026-12-26');
});

test('weakest topic needs enough answers', () => {
  const state = emptyState();
  const subjects = [{ key: 'a', questions: [q('a')] }];
  for (let i = 0; i < 3; i++) recordAnswer(state, 'a', false, now);
  assert.equal(weakestTopic(subjects, state), null);
  recordAnswer(state, 'a', false, now);
  assert.equal(weakestTopic(subjects, state).name, 'Т');
});

test('Ukrainian plurals', () => {
  assert.deepEqual([1, 3, 5, 11, 21, 112].map((n) => plural(n, 'день', 'дні', 'днів')), ['день', 'дні', 'днів', 'днів', 'день', 'днів']);
});

test('question text is escaped', () => {
  assert.equal(rich('<img onerror=x> 1 < 2'), '&lt;img onerror=x&gt; 1 &lt; 2');
});

test('every bundled question is complete and renders', () => {
  const { subjects, tests } = JSON.parse(readFileSync(new URL('../src/questions.json', import.meta.url)));
  assert.equal(subjects.length, 4);
  const byId = new Map();
  for (const s of subjects) {
    assert.ok(s.questions.length > 300, s.key);
    for (const item of s.questions) {
      assert.ok(!byId.has(item.id), item.id);
      byId.set(item.id, item);
      const options = item.options || [];
      const ok = {
        single: () => options[item.answer] && options.length <= 5,
        match: () => item.answer.length === item.rows.length && item.answer.every((a) => options[a]),
        order: () => [...item.answer].sort().join() === '0,1,2,3' && options.length === 4,
        three: () => item.answer.length === 3 && options.length === 7,
        triple: () => item.groups.length === 3 && item.answer.every((a, i) => item.groups[i].options[a]),
        short: () => /^-?\d+(\.\d+)?$/.test(item.answer),
      }[item.type];
      assert.ok(ok(), item.id);
      for (const text of [item.text, item.explanation || '', ...options, ...(item.rows || []), ...(item.groups || []).flatMap((g) => g.options)]) {
        if (item.html && text !== item.explanation) {
          const left = text.replace(/<\/?(b|i|u|sub|sup|table|tr|td)>|<img src="https:\/\/zno\.osvita\.ua\/doc\/images\/[^"<>]+">/g, '');
          assert.ok(!/[<>]/.test(left), `${item.id}: ${left}`);
        }
        const html = item.html && text !== item.explanation ? richHtml(text, (u) => u) : rich(text);
        assert.ok(!html.includes('katex-error'), `${item.id}: ${text}`);
        assert.ok(!/\\(begin|frac|sqrt|\(|\[)/.test(html), `${item.id}: ${text}`);
      }
    }
  }
  for (const t of tests.filter((x) => x.year >= 2023)) {
    assert.equal(t.questions.reduce((n, id) => n + maxScore(byId.get(id)), 0), SCALE_MAX[t.subject], t.id);
  }
  assert.match(renderMath('2\\ \\text{%}', false, true), /%/);
});
