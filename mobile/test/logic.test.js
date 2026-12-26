import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  dayKey, emptyState, ensureDaily, loadState, mistakes, pick, plural, recordAnswer, shiftDay, stats, streak, weakestTopic,
} from '../src/logic.js';
import { renderMath, rich } from '../src/richtext.js';

const q = (id, extra = {}) => ({ id, topic: 'Т', text: '', options: ['1', '2'], answer: 0, ...extra });
const now = new Date(2026, 11, 26, 10);

test('daily set takes the same number from each subject and survives a restart', () => {
  const subjects = [
    { key: 'a', questions: [q('a1'), q('a2')] },
    { key: 'b', questions: [q('b1', { image: 'x' }), q('b2')] },
  ];
  const state = emptyState();
  const daily = ensureDaily(state, subjects, { now, online: false });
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
  const order = pick(['recent', 'old', 'bad', 'new'].map((id) => q(id)), state, 4).map((x) => x.id);
  assert.deepEqual(order, ['new', 'bad', 'old', 'recent']);
});

test('a mistake leaves the list after a right answer', () => {
  const state = emptyState();
  recordAnswer(state, 'a', false, now);
  assert.equal(mistakes([q('a')], state).length, 1);
  recordAnswer(state, 'a', true, now);
  assert.equal(mistakes([q('a')], state).length, 0);
  assert.equal(stats([q('a')], state).accuracy, 50);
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

test('every bundled question is complete and its formulas render', () => {
  const { subjects } = JSON.parse(readFileSync(new URL('../src/questions.json', import.meta.url)));
  assert.equal(subjects.length, 4);
  const ids = new Set();
  for (const s of subjects) {
    assert.ok(s.questions.length > 300, s.key);
    for (const item of s.questions) {
      assert.ok(!ids.has(item.id), item.id);
      ids.add(item.id);
      assert.ok(item.options[item.answer], item.id);
      assert.ok(item.options.length <= 5, item.id);
      for (const text of [item.text, ...item.options]) {
        const html = rich(text);
        assert.ok(!html.includes('katex-error'), `${item.id}: ${text}`);
        assert.ok(!/\\(begin|frac|sqrt)\b/.test(html), `${item.id}: ${text}`);
      }
    }
  }
  assert.match(renderMath('2\\ \\text{%}', false, true), /%/);
});
