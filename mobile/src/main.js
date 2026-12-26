import '@fontsource-variable/manrope';
import 'katex/dist/katex.min.css';
import './style.css';

import { App } from '@capacitor/app';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

import data from './questions.json';
import { icons } from './icons.js';
import {
  GENERAL_TOPIC, dayKey, emptyState, ensureDaily, loadState, mistakes, pick, plural,
  recordAnswer, shiftDay, stats, streak, topics, weakestTopic,
} from './logic.js';
import { scheduleReminder } from './reminder.js';
import { esc, rich } from './richtext.js';

const { subjects } = data;
const byId = new Map();
for (const s of subjects) for (const q of s.questions) byId.set(q.id, { ...q, subject: s });
const subjectOf = (key) => subjects.find((s) => s.key === key);

const LETTERS = ['А', 'Б', 'В', 'Г', 'Д'];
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

// ── answer form ───────────────────────────────────────────────────────────

function cell({ letter = '', mark = '', label = '' }) {
  return `<span class="cell ${mark}" ${label ? `aria-label="${esc(label)}"` : ''}>${letter}</span>`;
}

/** One row per question, one box per option, like the paper answer form. */
function answerForm(ids, picks, { reveal, name, action, current }) {
  const head = `<div class="form-row form-head"><span class="form-name"></span>${
    LETTERS.map((l) => `<span class="form-letter">${l}</span>`).join('')}</div>`;
  const rows = ids.map((id, i) => {
    const q = byId.get(id);
    const chosen = picks[id];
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
  const daily = ensureDaily(state, subjects, { online: navigator.onLine });
  const done = daily.ids.filter((id) => daily.picks[id] !== undefined);
  const right = done.filter((id) => daily.picks[id] === byId.get(id).answer).length;
  const finished = done.length === daily.ids.length;
  const days = streak(state);
  const date = new Date().toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' });
  const wrong = mistakes([...byId.values()], state).length;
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
        <span><b>Незавершений тест</b><small>${esc(subjectOf(state.test.subject).name)}, ${Object.keys(state.test.picks).length} з ${state.test.ids.length}</small></span>${icons.next}
      </button>` : ''}
    ${weak ? `
      <button class="row" data-do="practice-topic" data-arg="${weak.subject.key}" data-topic="${esc(weak.name)}">
        <span><b>Варто підтягнути: ${esc(weak.name)}</b><small>${esc(weak.subject.name)}, ${weak.accuracy}% правильних</small></span>${icons.next}
      </button>` : ''}
    ${wrong ? `
      <button class="row" data-do="review">
        <span><b>Повторити помилки</b><small>${questionsWord(wrong)}</small></span>${icons.next}
      </button>` : ''}`;
}

function bar(part, size) {
  return `<span class="bar"><i style="width:${size ? (part / size) * 100 : 0}%"></i></span>`;
}

function subjectsView() {
  return `
    <header class="head"><h1>Предмети</h1></header>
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
  const groups = subjects.map((s) => ({ s, list: mistakes(s.questions, state) })).filter((g) => g.list.length);
  const total = groups.reduce((n, g) => n + g.list.length, 0);
  if (!total) {
    return `<header class="head"><h1>Помилки</h1></header>
      <section class="empty"><p>Тут збираються питання, на які ви відповіли неправильно. Поки що таких немає.</p>
      <button class="primary" data-do="tab" data-arg="subjects">Обрати предмет</button></section>`;
  }
  return `
    <header class="head"><h1>Помилки</h1>
    <p class="sub">Питання зникає зі списку після правильної відповіді.</p></header>
    <button class="primary" data-do="review">Повторити всі: ${total}</button>
    ${groups.map(({ s, list }) => `<button class="row" data-do="review" data-arg="${s.key}">
        <span><b>${esc(s.name)}</b><small>${questionsWord(list.length)}</small></span>${icons.next}</button>`).join('')}`;
}

function progressView() {
  const all = stats([...byId.values()], state);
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
        <p><b>${all.total}</b>${plural(all.total, 'відповідь', 'відповіді', 'відповідей')}</p>
        <p><b>${all.accuracy === null ? '0' : all.accuracy}%</b>правильних</p>
        <p><b>${streak(state)}</b>${plural(streak(state), 'день', 'дні', 'днів')} поспіль</p>
      </div>
      <div class="calendar">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'].map((d) => `<span class="form-letter">${d}</span>`).join('')}${cells}</div>
    </section>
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
      <button class="plain danger" data-do="reset">Стерти весь поступ</button>
    </section>
    <p class="note">Питання: <a href="https://zno.osvita.ua" target="_blank" rel="noopener">zno.osvita.ua</a>. Відповіді зберігаються лише на цьому телефоні.</p>`;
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
      <h2>Теми</h2>
      ${topics(s.questions, state).map((t) => `
        <button class="row" data-do="practice-topic" data-arg="${key}" data-topic="${esc(t.name)}">
          <span><b>${esc(topicName(t.name))}</b><small>${t.seen} з ${t.size}${t.accuracy === null ? '' : `, ${t.accuracy}% правильних`}</small></span>${icons.next}
        </button>`).join('')}
      <p class="note">Опрацьовано ${st.seen} з ${st.size} питань.</p>
    </main>`;
}

// ── question screens ──────────────────────────────────────────────────────

function questionBody(q, chosen, reveal) {
  return `
    <p class="topic">${esc(q.subject.name)}${q.topic === GENERAL_TOPIC ? '' : `, ${esc(q.topic)}`}</p>
    <div class="question${q.text.length > 420 ? ' long' : ''}">${rich(q.text)}</div>
    ${q.image ? `<button class="picture" data-do="zoom" aria-label="Збільшити зображення"><img src="${esc(q.image)}" alt="Зображення до питання" data-fallback></button>` : ''}
    <div class="options">${q.options.map((text, i) => {
    let mark = '';
    if (chosen === i) mark = !reveal ? 'x' : i === q.answer ? 'x right' : 'x wrong';
    else if (reveal && i === q.answer) mark = 'key';
    const bare = text === LETTERS[i];
    return `<button class="option ${mark}" data-do="choose" data-arg="${i}" ${reveal ? 'disabled' : ''} aria-pressed="${chosen === i}">
        <span class="opt-letter">${LETTERS[i]}</span>${cell({ mark })}<span class="opt-text">${bare ? '' : rich(text)}</span></button>`;
  }).join('')}</div>`;
}

const sourceLink = (q) => (q.source
  ? `<a class="source" href="https://${esc(q.source)}" target="_blank" rel="noopener">Відкрити на zno.osvita.ua</a>` : '');

/** Daily set, practice and mistakes: feedback right after each answer. */
function practiceView(scr) {
  if (scr.pos >= scr.ids.length) return practiceSummary(scr);
  const q = byId.get(scr.ids[scr.pos]);
  const chosen = scr.picks[q.id];
  const reveal = chosen !== undefined;
  const verdict = !reveal ? '' : chosen === q.answer
    ? '<p class="verdict right">Правильно</p>'
    : `<p class="verdict wrong">Неправильно. Відповідь: ${LETTERS[q.answer]}</p>`;
  return `${topbar(scr.title, `<span class="count">${scr.pos + 1} / ${scr.ids.length}</span>`)}
    <main class="page">${questionBody(q, chosen, reveal)}${reveal ? sourceLink(q) : ''}</main>
    <footer class="dock" aria-live="polite">${verdict}${reveal
    ? `<button class="primary" data-do="next">${scr.pos + 1 < scr.ids.length ? 'Далі' : 'Завершити'}</button>`
    : '<button class="plain" data-do="next">Пропустити</button>'}</footer>`;
}

function practiceSummary(scr) {
  const answered = scr.ids.filter((id) => scr.picks[id] !== undefined);
  const right = answered.filter((id) => scr.picks[id] === byId.get(id).answer).length;
  return `${topbar(scr.title)}
    <main class="page">
      <header class="head"><h1>${answered.length ? `${right} з ${answered.length} правильно` : 'Усі питання пропущено'}</h1></header>
      ${answered.length ? `<section class="sheet">${answerForm(answered, scr.picks, { reveal: true, name: (q, i) => String(i + 1), action: 'look' })}</section>
      <p class="note">Натисніть на рядок, щоб переглянути питання.</p>` : ''}
    </main>
    <footer class="dock">${scr.again ? '<button class="primary" data-do="again">Ще питання</button>' : ''}
    <button class="${scr.again ? 'plain' : 'primary'}" data-do="back">Готово</button></footer>`;
}

function testView() {
  const t = state.test;
  const q = byId.get(t.ids[t.pos]);
  const last = t.pos === t.ids.length - 1;
  return `${topbar(subjectOf(t.subject).name, `<button class="count" data-do="test-form">${t.pos + 1} / ${t.ids.length}</button><span class="count" id="clock">${clock(t.seconds)}</span>`)}
    <main class="page">${questionBody(q, t.picks[q.id], false)}</main>
    <footer class="dock split">
      <button class="secondary" data-do="test-go" data-arg="${t.pos - 1}" ${t.pos ? '' : 'disabled'}>Попереднє</button>
      ${last ? '<button class="primary" data-do="test-form">До бланка</button>'
    : `<button class="primary" data-do="test-go" data-arg="${t.pos + 1}">Наступне</button>`}
    </footer>`;
}

function testFormView() {
  const t = state.test;
  const left = t.ids.length - Object.keys(t.picks).length;
  return `${topbar('Бланк відповідей')}
    <main class="page"><section class="sheet">${answerForm(t.ids, t.picks, { reveal: false, name: (q, i) => String(i + 1), action: 'test-jump', current: t.pos })}</section></main>
    <footer class="dock">${left ? `<p class="verdict">Без відповіді: ${left}</p>` : ''}
      <button class="primary" data-do="test-finish">Завершити тест</button></footer>`;
}

function resultView(r) {
  const right = r.ids.filter((id) => r.picks[id] === byId.get(id).answer).length;
  return `${topbar(subjectOf(r.subject).name)}
    <main class="page">
      <header class="head"><h1>${right} з ${r.ids.length} правильно</h1>
      <p class="sub">${Math.round((right / r.ids.length) * 100)}% за ${clock(r.seconds)}</p></header>
      <section class="sheet">${answerForm(r.ids, r.picks, { reveal: 'all', name: (q, i) => String(i + 1), action: 'look' })}</section>
      <p class="note">Хрестик показує вашу відповідь, зелена клітинка правильну. Натисніть на рядок, щоб переглянути питання.</p>
    </main>
    <footer class="dock"><button class="primary" data-do="back">Готово</button></footer>`;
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
  result: resultView, look: lookView, confirm: confirmView, zoom: zoomView,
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
      img.parentElement.replaceWith(box);
    };
  }
  window.scrollTo(0, keepScroll ? y : 0);
  runClock(top?.name === 'test');
}

function runClock(on) {
  clearInterval(timer);
  timer = null;
  if (!on) return;
  timer = setInterval(() => {
    if (document.hidden || !state.test) return;
    state.test.seconds += 1;
    const el = document.getElementById('clock');
    if (el) el.textContent = clock(state.test.seconds);
    if (state.test.seconds % 10 === 0) save();
  }, 1000);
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

const available = (list) => (navigator.onLine ? list : list.filter((q) => !q.image));

function startPractice(title, list, again) {
  const questions = pick(available(list), state, 10);
  if (!questions.length) {
    push({ name: 'confirm', title: 'Потрібен інтернет', text: 'Усі ці питання мають зображення, які завантажуються з мережі.', yes: 'Зрозуміло', run: back });
    return;
  }
  push({ name: 'practice', title, ids: questions.map((q) => q.id), picks: {}, pos: 0, again });
}

function practiceTopic(key, topic) {
  const list = subjectOf(key).questions.filter((q) => q.topic === topic);
  startPractice(topicName(topic), list, () => practiceTopic(key, topic));
}

function practiceSubject(key) {
  const s = subjectOf(key);
  startPractice(s.name, s.questions, () => practiceSubject(key));
}

function openDaily(pos) {
  const { ids, picks } = state.daily;
  push({ name: 'practice', title: 'Щоденний набір', ids, picks, pos, daily: true });
}

function startTest(key, count) {
  const list = pick(available(subjectOf(key).questions), state, count);
  state.test = { subject: key, ids: list.map((q) => q.id), picks: {}, seconds: 0, pos: 0 };
  save();
}

const actions = {
  tab(arg) { tab = arg; render(); },
  back,
  subject(key) { push({ name: 'subject', key }); },
  practice: practiceSubject,
  'practice-topic': (key, el) => practiceTopic(key, el.dataset.topic),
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
    const list = mistakes(key ? subjectOf(key).questions : [...byId.values()], state);
    startPractice('Помилки', list, null);
  },
  choose(arg) {
    const scr = stack[stack.length - 1];
    const i = Number(arg);
    if (scr.name === 'test') {
      const id = state.test.ids[state.test.pos];
      if (state.test.picks[id] === i) delete state.test.picks[id];
      else state.test.picks[id] = i;
    } else if (scr.name === 'practice') {
      const id = scr.ids[scr.pos];
      if (scr.picks[id] !== undefined) return;
      scr.picks[id] = i;
      recordAnswer(state, id, i === byId.get(id).answer);
    } else return;
    save();
    render({ keepScroll: true });
  },
  next() {
    const scr = stack[stack.length - 1];
    scr.pos += 1;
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
    const ids = scr.name === 'practice' ? scr.ids.filter((id) => scr.picks[id] !== undefined) : scr.ids;
    push({ name: 'look', id: ids[i], chosen: scr.picks[ids[i]] });
  },
  'test-start'(key, el) {
    const run = () => { startTest(key, Number(el.dataset.count)); push({ name: 'test' }); };
    if (!state.test) { run(); return; }
    push({
      name: 'confirm', title: 'Почати новий тест?', text: 'Є незавершений тест. Його відповіді буде втрачено.', yes: 'Почати новий',
      run: () => { stack.pop(); run(); },
    });
  },
  'test-resume'() { push({ name: 'test' }); },
  'test-go'(i) { state.test.pos = Number(i); save(); render(); },
  'test-form'() { push({ name: 'testForm' }); },
  'test-jump'(i) { state.test.pos = Number(i); back(); },
  'test-finish'() {
    const t = state.test;
    for (const id of t.ids) {
      if (t.picks[id] !== undefined) recordAnswer(state, id, t.picks[id] === byId.get(id).answer);
    }
    state.test = null;
    save();
    stack.pop();
    replace({ name: 'result', ...t });
  },
  confirm() { stack[stack.length - 1].run(); },
  zoom(_, el) { push({ name: 'zoom', src: el.querySelector('img').src }); },
  reload() { render({ keepScroll: true }); },
  'set-daily'(n) {
    state.settings.perSubject = Number(n);
    if (state.daily && !Object.keys(state.daily.picks).length) state.daily = null;
    save();
    render({ keepScroll: true });
  },
  'set-theme'(theme) { state.settings.theme = theme; save(); render({ keepScroll: true }); },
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

root.addEventListener('click', (e) => {
  const el = e.target.closest('[data-do]');
  if (el && !el.disabled) actions[el.dataset.do](el.dataset.arg, el);
});

root.addEventListener('change', async (e) => {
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

async function start() {
  const { value } = await Preferences.get({ key: STORE_KEY });
  state = loadState(value);
  if (state.test?.ids.some((id) => !byId.has(id))) state.test = null; // the bank changed after an update
  render();
  save();
}

start();
