import '@fontsource-variable/manrope';
import 'katex/dist/katex.min.css';
import './style.css';

import { App } from '@capacitor/app';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

import { exportBackup, parseBackup } from './backup.js';
import data from './questions.json';
import { icons } from './icons.js';
import {
  BREAK_SECONDS, GENERAL_TOPIC, SCALE_MAX, dayKey, dueToday, emptyState, ensureDaily, isComplete, loadState, maxScore, newTest,
  phaseIds, pick, plural, recordAnswer, scaled, score, shiftDay, stats, streak, togglePick, topics, upcoming, weakestTopic,
} from './logic.js';
import { LETTERS, TYPE_NAMES, cell, questionBody, worksOffline } from './question.js';
import { scheduleReminder } from './reminder.js';
import { esc } from './richtext.js';

const { subjects } = data;
const byId = new Map();
for (const s of subjects) for (const q of s.questions) byId.set(q.id, { ...q, subject: s });
const subjectOf = (key) => subjects.find((s) => s.key === key);

const all = [...byId.values()];
const STORE_KEY = 'nmt-daily';
const root = document.getElementById('app');

let state = emptyState();
let tab = 'today';
let stack = []; // screens above the current tab
let timer = null;

const save = () => Preferences.set({ key: STORE_KEY, value: JSON.stringify(state) });
const topicName = (name) => (name === GENERAL_TOPIC ? 'Різні теми' : name);
const questionsWord = (n) => `${n} ${plural(n, 'питання', 'питання', 'питань')}`;
const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const points = (ids, picks) => ids.reduce((n, id) => n + score(byId.get(id), picks[id]), 0);
const maxPoints = (ids) => ids.reduce((n, id) => n + maxScore(byId.get(id)), 0);
const isRight = (id, picks) => points([id], picks) === maxPoints([id]);
const usable = (q) => navigator.onLine || worksOffline(q);

// ── answer form ───────────────────────────────────────────────────────────

/** One row per question, one box per option, like the paper answer form. */
function answerForm(ids, picks, { reveal, name, action, current }) {
  const head = `<div class="form-row form-head"><span class="form-name"></span>${
    LETTERS.map((l) => `<span class="form-letter">${l}</span>`).join('')}</div>`;
  const rows = ids.map((id, i) => {
    const q = byId.get(id);
    const chosen = picks[id];
    if (q.type !== 'single') {
      const got = score(q, chosen), max = maxScore(q);
      const note = reveal ? (chosen === undefined && reveal !== 'all' ? '' : `${got} з ${max}`)
        : isComplete(q, chosen) ? 'заповнено' : chosen === undefined ? '' : 'не до кінця';
      return `<button class="form-row${current === i ? ' current' : ''}" data-do="${action}" data-arg="${i}">
        <span class="form-name">${esc(name(q, i))}</span><span class="form-note ${!reveal ? '' : got === max ? 'right' : 'wrong'}">${note}</span></button>`;
    }
    const cells = LETTERS.map((_, k) => {
      if (k >= q.options.length) return '<span class="cell none"></span>';
      let mark = '';
      if (chosen === k) mark = !reveal ? 'x' : k === q.answer ? 'x right' : 'x wrong';
      else if (reveal && k === q.answer && (chosen !== undefined || reveal === 'all')) mark = 'key';
      return cell({ mark });
    }).join('');
    const status = chosen === undefined ? 'без відповіді'
      : !reveal ? `обрано ${LETTERS[chosen]}`
        : chosen === q.answer ? 'правильно' : 'неправильно';
    const tag = action ? 'button' : 'div';
    return `<${tag} class="form-row${current === i ? ' current' : ''}" ${action ? `data-do="${action}" data-arg="${i}"` : ''} aria-label="${esc(name(q, i))}, ${status}">
      <span class="form-name">${esc(name(q, i))}</span>${cells}</${tag}>`;
  }).join('');
  return `<div class="form">${head}${rows}</div>`;
}

// ── tabs ──────────────────────────────────────────────────────────────────

function todayView() {
  const daily = ensureDaily(state, subjects, { usable });
  const done = daily.ids.filter((id) => daily.picks[id] !== undefined);
  const right = done.filter((id) => isRight(id, daily.picks)).length;
  const finished = done.length === daily.ids.length;
  const days = streak(state);
  const date = new Date().toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' });
  const due = dueToday(all, state).length;
  const weak = weakestTopic(subjects, state);

  return `
    <header class="head">
      <p class="date">${esc(date)}</p>
      <h1>${finished ? `${right} з ${daily.ids.length} правильно` : 'Питання на сьогодні'}</h1>
      ${days ? `<p class="sub">${days} ${plural(days, 'день', 'дні', 'днів')} поспіль із практикою</p>` : ''}
    </header>
    <section class="sheet">
      ${answerForm(daily.ids, daily.picks, { reveal: true, name: (q) => q.subject.name, action: 'daily-open' })}
      ${finished
    ? '<p class="note">Завтра тут будуть нові питання. Натисніть на рядок, щоб переглянути питання.</p>'
    : `<button class="primary" data-do="daily-start">${done.length ? 'Продовжити' : 'Почати'}</button>`}
    </section>
    ${state.test ? `
      <button class="row" data-do="test-resume">
        <span><b>Незавершений тест</b><small>${esc(state.test.title)}</small></span>${icons.next}
      </button>` : ''}
    ${weak ? `
      <button class="row" data-do="practice-topic" data-arg="${weak.subject.key}" data-topic="${esc(weak.name)}">
        <span><b>Варто підтягнути: ${esc(weak.name)}</b><small>${esc(weak.subject.name)}, ${weak.accuracy}% правильних</small></span>${icons.next}
      </button>` : ''}
    ${due ? `
      <button class="row" data-do="review">
        <span><b>Повторити помилки</b><small>${questionsWord(due)} на сьогодні</small></span>${icons.next}
      </button>` : ''}`;
}

function bar(part, size) {
  return `<span class="bar"><i style="width:${size ? (part / size) * 100 : 0}%"></i></span>`;
}

function subjectsView() {
  return `
    <header class="head"><h1>Предмети</h1></header>
    <button class="row tall" data-do="nmt">
      <span><b>Повна симуляція НМТ</b><small>Справжні тести 2023–2026 років, чотири предмети, час і бал за шкалою 100–200</small></span>${icons.next}
    </button>
    ${subjects.map((s) => {
    const st = stats(s.questions, state);
    return `<button class="row tall" data-do="subject" data-arg="${s.key}">
        <span><b>${esc(s.name)}</b>
        <small>${st.seen} з ${st.size} питань${st.accuracy === null ? '' : `, ${st.accuracy}% правильних`}</small>
        ${bar(st.seen, st.size)}</span>${icons.next}
      </button>`;
  }).join('')}`;
}

function mistakesView() {
  const groups = subjects.map((s) => ({ s, list: dueToday(s.questions, state) })).filter((g) => g.list.length);
  const total = groups.reduce((n, g) => n + g.list.length, 0);
  const later = upcoming(all, state);
  if (!total && !later.length) {
    return `<header class="head"><h1>Помилки</h1></header>
      <section class="empty"><p>Тут збираються питання, на які ви відповіли неправильно. Поки що таких немає.</p>
      <button class="primary" data-do="tab" data-arg="subjects">Обрати предмет</button></section>`;
  }
  const dayName = (key) => (key === dayKey(shiftDay(new Date(), 1)) ? 'Завтра'
    : new Date(`${key}T12:00`).toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' }));
  return `
    <header class="head"><h1>Помилки</h1>
    <p class="sub">Після правильної відповіді питання повертається через день, потім через 3 дні й через тиждень.</p></header>
    ${total ? `<button class="primary" data-do="review">Повторити на сьогодні: ${total}</button>` : '<p class="note">На сьогодні все повторено.</p>'}
    ${groups.map(({ s, list }) => `<button class="row" data-do="review" data-arg="${s.key}">
        <span><b>${esc(s.name)}</b><small>${questionsWord(list.length)}</small></span>${icons.next}</button>`).join('')}
    ${later.length ? `<h2>Далі за розкладом</h2><section class="sheet plan">${later.map(([day, n]) => (
    `<p><span>${esc(dayName(day))}</span><b>${questionsWord(n)}</b></p>`)).join('')}</section>` : ''}`;
}

function progressView() {
  const total = stats(all, state);
  const now = new Date();
  const weekday = (now.getDay() + 6) % 7;
  const first = shiftDay(now, -weekday - 28);
  const cells = Array.from({ length: 35 }, (_, i) => {
    const d = shiftDay(first, i);
    const entry = state.days[dayKey(d)];
    const future = dayKey(d) > dayKey(now);
    const label = `${d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })}: ${entry ? questionsWord(entry[0]) : 'немає відповідей'}`;
    return cell({ mark: `${entry ? 'x' : ''}${future ? ' future' : ''}${dayKey(d) === dayKey(now) ? ' today' : ''}`, label });
  }).join('');
  const { settings } = state;
  const seg = (name, value, options) => `<div class="seg" role="group">${options.map(([v, text]) => (
    `<button data-do="${name}" data-arg="${v}" aria-pressed="${String(v) === String(value)}">${text}</button>`)).join('')}</div>`;

  return `
    <header class="head"><h1>Поступ</h1></header>
    <section class="sheet">
      <div class="figures">
        <p><b>${total.total}</b>${plural(total.total, 'відповідь', 'відповіді', 'відповідей')}</p>
        <p><b>${total.accuracy === null ? '0' : total.accuracy}%</b>правильних</p>
        <p><b>${streak(state)}</b>${plural(streak(state), 'день', 'дні', 'днів')} поспіль</p>
      </div>
      <div class="calendar">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'].map((d) => `<span class="form-letter">${d}</span>`).join('')}${cells}</div>
    </section>
    ${state.results.length ? `<h2>Симуляції НМТ</h2>
    <section class="sheet plan">${state.results.slice(-5).reverse().map((r) => `
      <p><span>${esc(r.title)}<small>${new Date(`${r.day}T12:00`).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })}</small></span>
      <span class="scores">${r.parts.map(([subject, raw]) => `${esc(subjectOf(subject).name)}: <b>${scaled(subject, raw) ?? 'не складено'}</b>`).join('<br>')}</span></p>`).join('')}</section>` : ''}
    <h2>Точність за предметами</h2>
    <section class="sheet accuracy">
      ${subjects.map((s) => {
    const st = stats(s.questions, state);
    return `<div><span>${esc(s.name)}</span><b>${st.accuracy === null ? 'ще немає' : `${st.accuracy}%`}</b>${bar(st.accuracy || 0, 100)}</div>`;
  }).join('')}
    </section>
    <h2>Налаштування</h2>
    <section class="sheet settings">
      <div><span>Щоденний набір, питань</span>${seg('set-daily', settings.perSubject, [1, 2, 3].map((n) => [n, n * subjects.length]))}
        <small>Нова кількість діятиме із завтрашнього дня, якщо сьогодні ви вже почали.</small></div>
      ${Capacitor.isNativePlatform() ? `
      <div class="inline"><label for="reminder-on">Щоденне нагадування</label>
        <input type="checkbox" class="switch" id="reminder-on" ${settings.reminder ? 'checked' : ''}></div>
      ${settings.reminder ? `<div class="inline"><label for="reminder-time">Час нагадування</label>
        <input type="time" id="reminder-time" value="${settings.reminder}"></div>` : ''}
      <p class="error" id="reminder-error" hidden>Сповіщення вимкнено для застосунку. Дозвольте їх у налаштуваннях телефона.</p>` : ''}
      <div><span>Тема</span>${seg('set-theme', settings.theme, [['auto', 'Як у системі'], ['light', 'Світла'], ['dark', 'Темна']])}</div>
      <div><span>Резервна копія поступу</span>
        <div class="choices two"><button class="secondary" data-do="export">Зберегти</button><button class="secondary" data-do="import">Відновити</button></div>
        <small>Збережіть файл у хмарі чи надішліть собі, щоб перенести поступ на інший телефон.</small>
        <input type="file" id="backup-file" hidden>
        <p class="error" id="backup-error" hidden></p></div>
      <button class="plain danger" data-do="reset">Стерти весь поступ</button>
    </section>
    <p class="note">Питання: <a href="https://zno.osvita.ua" target="_blank" rel="noopener">zno.osvita.ua</a>. Відповіді зберігаються лише на цьому телефоні. Пояснення створено за допомогою ШІ, поки що вони є до теми «Рівняння і нерівності».</p>`;
}

// ── subject screen ────────────────────────────────────────────────────────

function topbar(title, extra = '') {
  return `<div class="topbar"><button class="icon" data-do="back" aria-label="Назад">${icons.back}</button><b>${esc(title)}</b>${extra}</div>`;
}

function subjectView({ key }) {
  const s = subjectOf(key);
  const st = stats(s.questions, state);
  return `${topbar(s.name)}
    <main class="page">
      <section class="sheet">
        <p class="lead">Відповідайте й одразу бачте правильний варіант. Спершу йдуть питання, яких ви ще не бачили.</p>
        <button class="primary" data-do="practice" data-arg="${key}">Тренуватися</button>
      </section>
      <section class="sheet">
        <p class="lead">Пробний тест: відповіді можна змінювати, результат видно в кінці.</p>
        <div class="choices">${[10, 20, 30].map((n) => (
    `<button class="secondary" data-do="test-start" data-arg="${key}" data-count="${n}">${questionsWord(n)}</button>`)).join('')}</div>
      </section>
      ${Object.keys(TYPE_NAMES).some((t) => s.questions.some((q) => q.type === t)) ? `<h2>Інші типи завдань</h2>
      ${Object.entries(TYPE_NAMES).map(([type, name]) => {
    const list = s.questions.filter((q) => q.type === type);
    const ts = stats(list, state);
    return list.length ? `<button class="row" data-do="practice-type" data-arg="${key}" data-type="${type}">
          <span><b>${name}</b><small>${ts.seen} з ${ts.size}${ts.accuracy === null ? '' : `, ${ts.accuracy}% правильних`}</small></span>${icons.next}</button>` : '';
  }).join('')}` : ''}
      <h2>Теми</h2>
      ${topics(s.questions, state).map((t) => `
        <button class="row" data-do="practice-topic" data-arg="${key}" data-topic="${esc(t.name)}">
          <span><b>${esc(topicName(t.name))}</b><small>${t.seen} з ${t.size}${t.accuracy === null ? '' : `, ${t.accuracy}% правильних`}</small></span>${icons.next}
        </button>`).join('')}
      <p class="note">Опрацьовано ${st.seen} з ${st.size} питань.</p>
    </main>`;
}

// ── question screens ──────────────────────────────────────────────────────

const sourceLink = (q) => (q.source
  ? `<a class="source" href="https://${esc(q.source)}" target="_blank" rel="noopener">Відкрити на zno.osvita.ua</a>` : '');

/** Daily set, practice and mistakes: feedback right after each answer. */
function practiceView(scr) {
  if (scr.pos >= scr.ids.length) return practiceSummary(scr);
  const q = byId.get(scr.ids[scr.pos]);
  const chosen = scr.picks[q.id];
  const reveal = chosen !== undefined;
  const got = score(q, chosen), max = maxScore(q);
  const answer = q.type === 'single' ? `. Відповідь: ${LETTERS[q.answer]}` : '';
  const verdict = !reveal ? '' : got === max ? '<p class="verdict right">Правильно</p>'
    : got ? `<p class="verdict wrong">Частково: ${got} з ${max} балів</p>`
      : `<p class="verdict wrong">Неправильно${answer}</p>`;
  const next = `<button class="primary" data-do="next">${scr.pos + 1 < scr.ids.length ? 'Далі' : 'Завершити'}</button>`;
  const skip = '<button class="plain" data-do="next">Пропустити</button>';
  const check = `<button class="primary" data-do="check" ${isComplete(q, scr.draft) ? '' : 'disabled'}>Перевірити</button>`;
  return `${topbar(scr.title, `<span class="count">${scr.pos + 1} / ${scr.ids.length}</span>`)}
    <main class="page">${questionBody(q, reveal ? chosen : scr.draft, reveal)}${reveal ? sourceLink(q) : ''}</main>
    <footer class="dock${!reveal && q.type !== 'single' ? ' split' : ''}" aria-live="polite">${verdict}${reveal ? next : q.type === 'single' ? skip : skip + check}</footer>`;
}

function practiceSummary(scr) {
  const answered = scr.ids.filter((id) => scr.picks[id] !== undefined);
  const right = answered.filter((id) => isRight(id, scr.picks)).length;
  return `${topbar(scr.title)}
    <main class="page">
      <header class="head"><h1>${answered.length ? `${right} з ${answered.length} правильно` : 'Усі питання пропущено'}</h1></header>
      ${answered.length ? `<section class="sheet">${answerForm(answered, scr.picks, { reveal: true, name: (q, i) => String(i + 1), action: 'look' })}</section>
      <p class="note">Натисніть на рядок, щоб переглянути питання.</p>` : ''}
    </main>
    <footer class="dock">${scr.again ? '<button class="primary" data-do="again">Ще питання</button>' : ''}
    <button class="${scr.again ? 'plain' : 'primary'}" data-do="back">Готово</button></footer>`;
}

const timeLeft = (t) => {
  const { limit } = t.phases[t.phase];
  return limit ? Math.max(0, limit - t.seconds) : t.seconds;
};

function testView() {
  const t = state.test;
  const ids = phaseIds(t);
  const q = byId.get(ids[t.pos]);
  const last = t.pos === ids.length - 1;
  return `${topbar(q.subject.name, `<button class="count" data-do="test-form">${t.pos + 1} / ${ids.length}</button><span class="count" id="clock">${clock(timeLeft(t))}</span>`)}
    <main class="page">${questionBody(q, t.picks[q.id], false)}</main>
    <footer class="dock split">
      <button class="secondary" data-do="test-go" data-arg="${t.pos - 1}" ${t.pos ? '' : 'disabled'}>Попереднє</button>
      ${last ? '<button class="primary" data-do="test-form">До бланка</button>'
    : `<button class="primary" data-do="test-go" data-arg="${t.pos + 1}">Наступне</button>`}
    </footer>`;
}

/** Answer forms for each subject, numbered as on the real form. Rows open by their place in the block. */
function partForms(parts, picks, options) {
  let offset = 0;
  return parts.map(({ subject, ids }) => {
    const from = offset;
    offset += ids.length;
    const form = answerForm(ids, picks, { ...options, name: (q, i) => String(i + 1), current: options.current - from })
      .replace(/data-arg="(\d+)"/g, (_, i) => `data-arg="${Number(i) + from}"`);
    return `${parts.length > 1 ? `<h2>${esc(subjectOf(subject).name)}</h2>` : ''}<section class="sheet">${form}</section>`;
  }).join('');
}

function testFormView() {
  const t = state.test;
  const ids = phaseIds(t);
  const left = ids.filter((id) => !isComplete(byId.get(id), t.picks[id])).length;
  const more = t.phase < t.phases.length - 1;
  return `${topbar('Бланк відповідей', `<span class="count" id="clock">${clock(timeLeft(t))}</span>`)}
    <main class="page">${partForms(t.phases[t.phase].parts, t.picks, { reveal: false, action: 'test-jump', current: t.pos })}</main>
    <footer class="dock">${left ? `<p class="verdict">Без повної відповіді: ${left}</p>` : ''}
      <button class="primary" data-do="test-end">${more ? 'Завершити блок' : 'Завершити тест'}</button></footer>`;
}

function restView() {
  const t = state.test;
  const left = Math.max(0, BREAK_SECONDS - t.rest);
  const names = t.phases[t.phase].parts.map((p) => subjectOf(p.subject).name);
  return `${topbar('Перерва')}
    <main class="page"><header class="head"><h1 id="clock">${clock(left)}</h1>
      <p class="sub">На НМТ між блоками є 20 хвилин перерви. Можна почати раніше.</p></header>
      <section class="sheet"><p>Другий блок: ${esc(names.join(' і '))}, ${t.phases[t.phase].limit / 60} хвилин.</p></section></main>
    <footer class="dock"><button class="primary" data-do="rest-end">Почати другий блок</button></footer>`;
}

function resultView(r) {
  const parts = r.phases.flatMap((p) => p.parts);
  const ids = parts.flatMap((p) => p.ids);
  if (r.kind === 'quick') {
    const right = ids.filter((id) => isRight(id, r.picks)).length;
    return `${topbar(r.title)}
    <main class="page">
      <header class="head"><h1>${right} з ${ids.length} правильно</h1>
      <p class="sub">${points(ids, r.picks)} з ${maxPoints(ids)} балів за ${clock(r.total)}</p></header>
      ${partForms(parts, r.picks, { reveal: 'all', action: 'look' })}
      <p class="note">Хрестик показує вашу відповідь, зелена клітинка правильну. Натисніть на рядок, щоб переглянути питання.</p>
    </main>
    <footer class="dock"><button class="primary" data-do="back">Готово</button></footer>`;
  }
  return `${topbar(r.title)}
    <main class="page">
      <header class="head"><h1>Результат</h1><p class="sub">Час виконання: ${clock(r.total)}</p></header>
      <section class="sheet accuracy">${parts.map((p) => {
    const raw = points(p.ids, r.picks);
    const value = scaled(p.subject, raw);
    return `<div><span>${esc(subjectOf(p.subject).name)}<small>${raw} з ${SCALE_MAX[p.subject]} балів</small></span>
          <b class="big">${value ?? 'не складено'}</b>${bar(raw, SCALE_MAX[p.subject])}</div>`;
  }).join('')}</section>
      <p class="note">Бал орієнтовний: його визначено за таблицею НМТ 2026 року, а для 2027 року вона може змінитися.</p>
      ${partForms(parts, r.picks, { reveal: 'all', action: 'look' })}
    </main>
    <footer class="dock"><button class="primary" data-do="back">Готово</button></footer>`;
}

// ── NMT simulation ────────────────────────────────────────────────────────

const ORDER = ['ukrainian', 'math', 'history', 'biology'];

/** Papers of one session, subject by subject. Older ones had a different number of tasks. */
const variants = (() => {
  const found = new Map();
  for (const t of data.tests) {
    if (t.year < 2023) continue;
    const title = `${t.year}, ${t.session}`;
    if (!found.has(title)) found.set(title, { year: t.year, title, papers: {} });
    found.get(title).papers[t.subject] = t.questions;
  }
  return [...found.values()].sort((a, b) => b.year - a.year || a.title.localeCompare(b.title, 'uk'));
})();

function nmtView() {
  return `${topbar('Симуляція НМТ')}
    <main class="page">
      <section class="sheet"><p>Повний тест: українська мова й математика, 120 хвилин. Перерва 20 хвилин. Потім історія України й біологія, ще 120 хвилин.</p>
      <p class="lead-note">Можна пройти й один предмет за 60 хвилин. Час іде, лише поки застосунок відкрито.</p></section>
      ${variants.map((v, i) => `<button class="row" data-do="nmt-variant" data-arg="${i}"><span><b>НМТ ${esc(v.title)}</b>
        <small>${ORDER.every((k) => v.papers[k]) ? 'чотири предмети' : ORDER.filter((k) => v.papers[k]).map((k) => subjectOf(k).name).join(', ')}</small></span>${icons.next}</button>`).join('')}
    </main>`;
}

function variantView({ index }) {
  const v = variants[index];
  const full = ORDER.every((k) => v.papers[k]);
  return `${topbar(`НМТ ${v.title}`)}
    <main class="page">
      ${full ? `<section class="sheet"><p class="lead">Чотири предмети, як на справжньому НМТ.</p>
        <button class="primary" data-do="nmt-start" data-arg="${index}">Пройти весь тест, 4 години</button></section>` : ''}
      <h2>Один предмет, 60 хвилин</h2>
      ${ORDER.filter((k) => v.papers[k]).map((k) => `<button class="row" data-do="nmt-start" data-arg="${index}" data-subject="${k}">
        <span><b>${esc(subjectOf(k).name)}</b><small>${v.papers[k].length} завдань, до ${SCALE_MAX[k]} балів</small></span>${icons.next}</button>`).join('')}
    </main>`;
}

function lookView({ id, chosen }) {
  const q = byId.get(id);
  return `${topbar(q.subject.name)}<main class="page">${questionBody(q, chosen, true)}${sourceLink(q)}</main>`;
}

function confirmView(scr) {
  return `<div class="dialog-wrap"><div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg">
    <h2 id="dlg">${esc(scr.title)}</h2><p>${esc(scr.text)}</p>
    <button class="primary ${scr.danger ? 'danger' : ''}" data-do="confirm">${esc(scr.yes)}</button>
    <button class="plain" data-do="back">Скасувати</button></div></div>`;
}

const zoomView = ({ src }) => `<button class="zoom" data-do="back" aria-label="Закрити зображення"><span class="zoom-scroll"><img src="${esc(src)}" alt="Зображення до питання"></span></button>`;

// ── rendering ─────────────────────────────────────────────────────────────

const TABS = [
  ['today', 'Сьогодні', todayView],
  ['subjects', 'Предмети', subjectsView],
  ['mistakes', 'Помилки', mistakesView],
  ['progress', 'Поступ', progressView],
];
const SCREENS = {
  subject: subjectView, practice: practiceView, test: testView, testForm: testFormView,
  rest: restView, result: resultView, nmt: nmtView, variant: variantView, look: lookView, confirm: confirmView, zoom: zoomView,
};

function applyTheme() {
  const { theme } = state.settings;
  if (document.documentElement.dataset.theme === theme) return;
  document.documentElement.dataset.theme = theme;
  if (!Capacitor.isNativePlatform()) return;
  const style = { auto: SystemBarsStyle.Default, light: SystemBarsStyle.Light, dark: SystemBarsStyle.Dark }[theme];
  SystemBars.setStyle({ style }).catch(() => {});
}

function render({ keepScroll = false } = {}) {
  const y = window.scrollY;
  const top = stack[stack.length - 1];
  applyTheme();
  if (top) {
    root.innerHTML = SCREENS[top.name](top);
  } else {
    root.innerHTML = `<main class="page tabbed">${TABS.find(([id]) => id === tab)[2]()}</main>
      <nav class="tabs">${TABS.map(([id, label]) => (
      `<button data-do="tab" data-arg="${id}" ${id === tab ? 'aria-current="page"' : ''}>${icons[id]}${label}</button>`)).join('')}</nav>`;
  }
  for (const img of root.querySelectorAll('img[data-fallback]')) {
    img.onerror = () => {
      const box = document.createElement('div');
      box.className = 'picture-missing';
      box.innerHTML = '<p>Зображення не завантажилося. Для нього потрібен інтернет.</p><button class="secondary" data-do="reload">Спробувати ще раз</button>';
      (img.closest('.picture') || img).replaceWith(box);
    };
  }
  window.scrollTo(0, keepScroll ? y : 0);
  runClock(['test', 'testForm', 'rest'].includes(top?.name));
}

function runClock(on) {
  clearInterval(timer);
  timer = null;
  if (!on) return;
  timer = setInterval(() => {
    const t = state.test;
    if (document.hidden || !t) return;
    if (t.rest !== null) t.rest += 1;
    else {
      t.seconds += 1;
      t.total += 1;
    }
    const el = document.getElementById('clock');
    if (el) el.textContent = clock(t.rest !== null ? Math.max(0, BREAK_SECONDS - t.rest) : timeLeft(t));
    if (t.total % 10 === 0) save();
    const { limit } = t.phases[t.phase];
    if (t.rest === null && limit && t.seconds >= limit) endPhase();
  }, 1000);
}

/** Closes the current block of a test: goes to the break, or counts the result after the last one. */
function endPhase() {
  const t = state.test;
  while (['test', 'testForm', 'confirm', 'zoom'].includes(stack[stack.length - 1]?.name)) stack.pop();
  if (t.phase < t.phases.length - 1) {
    Object.assign(t, { phase: t.phase + 1, seconds: 0, pos: 0, rest: 0 });
    save();
    push({ name: 'rest' });
    return;
  }
  const parts = t.phases.flatMap((p) => p.parts);
  for (const id of parts.flatMap((p) => p.ids)) {
    if (t.picks[id] !== undefined) recordAnswer(state, id, isRight(id, t.picks));
  }
  if (t.kind === 'nmt') {
    state.results.push({ day: dayKey(), title: t.title, parts: parts.map((p) => [p.subject, points(p.ids, t.picks), maxPoints(p.ids)]) });
  }
  state.test = null;
  save();
  push({ ...t, name: 'result' });
}

const push = (scr) => { stack.push(scr); render(); };
const replace = (scr) => { stack[stack.length - 1] = scr; render(); };

function back() {
  if (!stack.length) return false;
  stack.pop();
  render();
  save();
  return true;
}

// ── actions ───────────────────────────────────────────────────────────────

const available = (list) => list.filter(usable);

function startPractice(title, list, again) {
  const questions = pick(available(list), state, 10);
  if (!questions.length) {
    push({ name: 'confirm', title: 'Потрібен інтернет', text: 'Зображення до цих питань завантажуються з мережі.', yes: 'Зрозуміло', run: back });
    return;
  }
  push({ name: 'practice', title, ids: questions.map((q) => q.id), picks: {}, pos: 0, again });
}

function practiceTopic(key, topic) {
  const list = subjectOf(key).questions.filter((q) => q.topic === topic);
  startPractice(topicName(topic), list, () => practiceTopic(key, topic));
}

function practiceType(key, type) {
  startPractice(TYPE_NAMES[type], subjectOf(key).questions.filter((q) => q.type === type), () => practiceType(key, type));
}

function practiceSubject(key) {
  const s = subjectOf(key);
  startPractice(s.name, s.questions, () => practiceSubject(key));
}

function openDaily(pos) {
  const { ids, picks } = state.daily;
  push({ name: 'practice', title: 'Щоденний набір', ids, picks, pos, daily: true });
}

/** Starts a test, asking first when it would replace an unfinished one. */
function startTest(test) {
  const run = () => { state.test = test; save(); push({ name: 'test' }); };
  if (!state.test) { run(); return; }
  push({
    name: 'confirm', title: 'Почати новий тест?', text: 'Є незавершений тест. Його відповіді буде втрачено.', yes: 'Почати новий',
    run: () => { stack.pop(); run(); },
  });
}

const actions = {
  tab(arg) { tab = arg; render(); },
  back,
  subject(key) { push({ name: 'subject', key }); },
  practice: practiceSubject,
  'practice-topic': (key, el) => practiceTopic(key, el.dataset.topic),
  'practice-type': (key, el) => practiceType(key, el.dataset.type),
  'daily-start'() {
    const { ids, picks } = state.daily;
    openDaily(ids.findIndex((id) => picks[id] === undefined));
  },
  'daily-open'(i) {
    const id = state.daily.ids[i];
    if (state.daily.picks[id] === undefined) openDaily(Number(i));
    else push({ name: 'look', id, chosen: state.daily.picks[id] });
  },
  review(key) {
    const list = dueToday(key ? subjectOf(key).questions : all, state);
    startPractice('Помилки', list, null);
  },
  choose(arg, el) {
    const scr = stack[stack.length - 1];
    const i = Number(arg);
    const row = Number(el.dataset.row);
    if (scr.name === 'test') {
      const id = phaseIds(state.test)[state.test.pos];
      setPick(state.test.picks, id, togglePick(byId.get(id), state.test.picks[id], i, row));
    } else if (scr.name === 'practice') {
      const q = byId.get(scr.ids[scr.pos]);
      if (scr.picks[q.id] !== undefined) return;
      if (q.type === 'single') answer(scr, q, i);
      else scr.draft = togglePick(q, scr.draft, i, row);
    } else return;
    save();
    render({ keepScroll: true });
  },
  check() {
    const scr = stack[stack.length - 1];
    answer(scr, byId.get(scr.ids[scr.pos]), scr.draft);
    save();
    render({ keepScroll: true });
  },
  sign() {
    const input = document.getElementById('short');
    input.value = input.value.startsWith('-') ? input.value.slice(1) : `-${input.value}`;
    typeShort(input.value);
    input.focus();
  },
  next() {
    const scr = stack[stack.length - 1];
    scr.pos += 1;
    scr.draft = undefined;
    if (scr.daily) {
      while (scr.pos < scr.ids.length && scr.picks[scr.ids[scr.pos]] !== undefined) scr.pos += 1;
    }
    render();
  },
  again() {
    const { again } = stack.pop();
    again();
  },
  look(i) {
    const scr = stack[stack.length - 1];
    const ids = scr.name === 'practice' ? scr.ids.filter((id) => scr.picks[id] !== undefined)
      : scr.phases.flatMap((p) => p.parts.flatMap((part) => part.ids));
    push({ name: 'look', id: ids[i], chosen: scr.picks[ids[i]] });
  },
  'test-start'(key, el) {
    const s = subjectOf(key);
    const ids = pick(available(s.questions), state, Number(el.dataset.count)).map((q) => q.id);
    startTest(newTest('quick', s.name, [{ parts: [{ subject: key, ids }], limit: null }]));
  },
  nmt() { push({ name: 'nmt' }); },
  'nmt-variant'(i) { push({ name: 'variant', index: Number(i) }); },
  'nmt-start'(i, el) {
    const { title, papers } = variants[i];
    const phase = (keys) => ({ parts: keys.map((k) => ({ subject: k, ids: papers[k] })), limit: keys.length * 3600 });
    const { subject } = el.dataset;
    startTest(newTest('nmt', `НМТ ${title}`, subject ? [phase([subject])] : [phase(ORDER.slice(0, 2)), phase(ORDER.slice(2))]));
  },
  'test-resume'() { push({ name: state.test.rest === null ? 'test' : 'rest' }); },
  'rest-end'() { state.test.rest = null; save(); replace({ name: 'test' }); },
  'test-go'(i) { state.test.pos = Number(i); save(); render(); },
  'test-form'() { push({ name: 'testForm' }); },
  'test-jump'(i) { state.test.pos = Number(i); back(); },
  'test-end'() {
    const t = state.test;
    if (t.kind === 'quick') { endPhase(); return; }
    const more = t.phase < t.phases.length - 1;
    push({
      name: 'confirm', title: more ? 'Завершити блок?' : 'Завершити тест?', text: more ? 'Повернутися до цього блоку буде не можна.' : 'Змінити відповіді буде не можна.',
      yes: 'Завершити', run: endPhase,
    });
  },
  confirm() { stack[stack.length - 1].run(); },
  zoom(_, el) { push({ name: 'zoom', src: (el.querySelector('img') || el).src }); },
  reload() { render({ keepScroll: true }); },
  'set-daily'(n) {
    state.settings.perSubject = Number(n);
    if (state.daily && !Object.keys(state.daily.picks).length) state.daily = null;
    save();
    render({ keepScroll: true });
  },
  'set-theme'(theme) { state.settings.theme = theme; save(); render({ keepScroll: true }); },
  async export() {
    try {
      await exportBackup(state, dayKey());
    } catch (e) {
      if (!/cancel/i.test(e.message)) backupError('Не вдалося зберегти копію. Спробуйте ще раз.');
    }
  },
  import() { document.getElementById('backup-file').click(); },
  reset() {
    push({
      name: 'confirm', title: 'Стерти весь поступ?', text: 'Зникнуть усі відповіді, помилки й статистика. Повернути їх не можна.', yes: 'Стерти', danger: true,
      run() {
        state = { ...emptyState(), settings: state.settings };
        save();
        back();
      },
    });
  },
};

const setPick = (picks, id, value) => {
  if (value === undefined) delete picks[id];
  else picks[id] = value;
};

function answer(scr, q, value) {
  scr.picks[q.id] = value;
  scr.draft = undefined;
  recordAnswer(state, q.id, isRight(q.id, scr.picks));
}

/** Stores a typed answer without a re-render, so the keyboard stays open. */
function typeShort(value) {
  const scr = stack[stack.length - 1];
  const draft = value.trim() === '' ? undefined : value.trim();
  if (scr.name === 'test') {
    setPick(state.test.picks, phaseIds(state.test)[state.test.pos], draft);
    save();
  } else {
    scr.draft = draft;
    root.querySelector('[data-do="check"]').disabled = !isComplete(byId.get(scr.ids[scr.pos]), draft);
  }
}

function backupError(text) {
  const el = document.getElementById('backup-error');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
}

async function restore(file) {
  const saved = parseBackup(await file.text());
  if (!saved) { backupError('Це не файл копії NMT Daily.'); return; }
  const { answers } = JSON.parse(saved);
  push({
    name: 'confirm', title: 'Відновити поступ?', text: `У копії ${questionsWord(Object.keys(answers).length)} з відповідями. Поточний поступ на цьому телефоні буде замінено.`, yes: 'Відновити',
    run() {
      // The reminder belongs to this phone, so the copy does not change it
      const { reminder } = state.settings;
      state = checked(loadState(saved));
      state.settings.reminder = reminder;
      back();
    },
  });
}

root.addEventListener('input', (e) => { if (e.target.id === 'short') typeShort(e.target.value); });

root.addEventListener('click', (e) => {
  const el = e.target.closest('[data-do]');
  if (el && !el.disabled) actions[el.dataset.do](el.dataset.arg, el);
});

root.addEventListener('change', async (e) => {
  if (e.target.id === 'backup-file' && e.target.files[0]) { restore(e.target.files[0]); return; }
  if (e.target.id !== 'reminder-on' && e.target.id !== 'reminder-time') return;
  const time = e.target.id === 'reminder-time' ? e.target.value : e.target.checked ? '18:00' : null;
  if (e.target.id === 'reminder-time' && !time) { render({ keepScroll: true }); return; }
  const ok = await scheduleReminder(time);
  state.settings.reminder = ok ? time : null;
  save();
  render({ keepScroll: true });
  if (!ok) document.getElementById('reminder-error').hidden = false;
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) save();
  else if (!stack.length) render({ keepScroll: true }); // the day may have changed
});

if (Capacitor.isNativePlatform()) {
  App.addListener('backButton', () => {
    if (back()) return;
    if (tab !== 'today') actions.tab('today');
    else App.minimizeApp();
  });
}

/** Drops what refers to questions that an update removed. */
function checked(loaded) {
  const known = (ids) => ids.every((id) => byId.has(id));
  if (loaded.test && !loaded.test.phases.every((p) => p.parts.every((part) => known(part.ids)))) loaded.test = null;
  if (loaded.daily && !known(loaded.daily.ids)) loaded.daily = null;
  if (loaded.test && !loaded.test.title) loaded.test.title = subjectOf(loaded.test.phases[0].parts[0].subject).name;
  return loaded;
}

async function start() {
  const { value } = await Preferences.get({ key: STORE_KEY });
  state = checked(loadState(value));
  render();
  save();
}

start();
