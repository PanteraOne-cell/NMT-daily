// Markup of a single task, whatever its type.
import images from './images.json';
import { GENERAL_TOPIC, isComplete, score } from './logic.js';
import { esc, rich, richHtml } from './richtext.js';

export const LETTERS = ['А', 'Б', 'В', 'Г', 'Д'];
const PLACES = ['Перша', 'Друга', 'Третя', 'Четверта'];

export const TYPE_NAMES = {
  match: 'На відповідність',
  order: 'На послідовність',
  three: 'Три правильні з семи',
  triple: 'Три запитання до опису',
  short: 'З короткою відповіддю',
};
const TYPE_HINTS = {
  match: 'До кожного рядка доберіть літеру.',
  order: 'Розташуйте події від першої до останньої.',
  three: 'Оберіть три правильні варіанти.',
  triple: 'Оберіть по одному варіанту в кожній групі.',
  short: 'Впишіть число. Дробове записуйте через кому.',
};

const imageUrl = (url) => (images[url] ? `images/${images[url]}` : url);
const urls = (q) => [...(q.image ? [q.image] : []), ...[...JSON.stringify(q).matchAll(/<img src=\\"([^"\\]+)/g)].map((m) => m[1])];

/** True when every picture of the question is bundled with the app. */
export const worksOffline = (q) => urls(q).every((u) => images[u]);

const text = (q, s, options) => (q.html ? richHtml(s, imageUrl, options) : rich(s));

export function cell({ letter = '', mark = '', label = '' }) {
  return `<span class="cell ${mark}" ${label ? `aria-label="${esc(label)}"` : ''}>${letter}</span>`;
}

function mark(chosen, right, reveal) {
  if (chosen) return !reveal ? 'x' : right ? 'x right' : 'x wrong';
  return reveal && right ? 'key' : '';
}

function optionList(q, options, marker, { isChosen, isRight, reveal, row }) {
  return `<div class="options">${options.map((option, i) => {
    const m = mark(isChosen(i), isRight(i), reveal);
    return `<button class="option ${m}" data-do="choose" data-arg="${i}" ${row === undefined ? '' : `data-row="${row}"`} ${reveal ? 'disabled' : ''} aria-pressed="${isChosen(i)}">
      <span class="opt-letter">${marker(i)}</span>${cell({ mark: m })}<span class="opt-text">${option === marker(i) ? '' : text(q, option, { zoom: false })}</span></button>`;
  }).join('')}</div>`;
}

function grid(q, pick, reveal) {
  const legend = `${q.optionsTitle ? `<p class="grid-title">${esc(q.optionsTitle)}</p>` : ''}
    <ol class="legend">${q.options.map((o, i) => `<li><b>${LETTERS[i]}</b><span>${text(q, o)}</span></li>`).join('')}</ol>`;
  const rows = q.answer.map((right, r) => {
    const name = q.rows ? text(q, q.rows[r]) : PLACES[r];
    return `<div class="pair"><div class="pair-name"><b>${r + 1}</b><span>${name}</span></div>
      <div class="pair-cells" role="group" aria-label="Рядок ${r + 1}">${q.options.map((_, i) => `
        <button class="pick ${mark(pick?.[r] === i, right === i, reveal)}" data-do="choose" data-arg="${i}" data-row="${r}" ${reveal ? 'disabled' : ''} aria-pressed="${pick?.[r] === i}">${LETTERS[i]}</button>`).join('')}</div></div>`;
  }).join('');
  return `${legend}${q.rowsTitle ? `<p class="grid-title">${esc(q.rowsTitle)}</p>` : ''}<div class="pairs">${rows}</div>`;
}

function shortAnswer(q, pick, reveal) {
  const state = !reveal ? '' : score(q, pick) ? 'right' : 'wrong';
  return `<div class="short ${state}">
      <input id="short" type="text" inputmode="decimal" autocomplete="off" maxlength="12" aria-label="Відповідь" placeholder="Відповідь" value="${esc(pick ?? '')}" ${reveal ? 'disabled' : ''}>
      ${reveal ? '' : '<button class="secondary" data-do="sign" aria-label="Змінити знак числа">+/−</button>'}</div>
    ${reveal && state === 'wrong' ? `<p class="key-line">Правильна відповідь: ${esc(q.answer.replace('.', ','))}</p>` : ''}`;
}

function controls(q, pick, reveal) {
  const number = (i) => String(i + 1);
  switch (q.type) {
    case 'match':
    case 'order': return grid(q, pick, reveal);
    case 'three': return optionList(q, q.options, number, { isChosen: (i) => !!pick?.includes(i), isRight: (i) => q.answer.includes(i), reveal });
    case 'triple': return q.groups.map((g, r) => `<p class="grid-title">${esc(g.title)}</p>${
      optionList(q, g.options, number, { isChosen: (i) => pick?.[r] === i, isRight: (i) => q.answer[r] === i, reveal, row: r })}`).join('');
    case 'short': return shortAnswer(q, pick, reveal);
    default: return optionList(q, q.options, (i) => LETTERS[i], { isChosen: (i) => pick === i, isRight: (i) => q.answer === i, reveal });
  }
}

export function questionBody(q, pick, reveal) {
  const long = q.text.replace(/<[^>]+>/g, '').length > 420;
  return `
    <p class="topic">${esc(q.subject.name)}${q.topic === GENERAL_TOPIC ? '' : `, ${esc(q.topic)}`}</p>
    <div class="question${long ? ' long' : ''}">${text(q, q.text)}</div>
    ${q.image ? `<button class="picture" data-do="zoom" aria-label="Збільшити зображення"><img src="${esc(imageUrl(q.image))}" alt="Зображення до питання" data-fallback></button>` : ''}
    ${TYPE_HINTS[q.type] ? `<p class="hint">${TYPE_HINTS[q.type]}</p>` : ''}
    ${controls(q, pick, reveal)}
    ${reveal && q.explanation ? `<section class="explain"><h2>Пояснення</h2><p>${rich(q.explanation)}</p></section>` : ''}`;
}

export const isAnswered = (q, pick) => isComplete(q, pick);
