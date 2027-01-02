import katex from 'katex';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const MATH = /\\\(([\s\S]+?)\\\)|\$\$([\s\S]+?)\$\$|(\\begin\{gather\*\}[\s\S]+?\\end\{gather\*\})/g;

export function renderMath(tex, displayMode, throwOnError = false) {
  return katex.renderToString(tex.replace(/\\text\{%\}/g, '\\%'), { displayMode, throwOnError, strict: false, trust: false, output: 'html' });
}

/** Escapes question text and typesets the formulas inside it. */
export function rich(text) {
  let out = '', last = 0;
  for (const m of text.matchAll(MATH)) {
    out += esc(text.slice(last, m.index));
    const display = m[1] === undefined;
    out += renderMath(m[1] ?? m[2] ?? m[3], display);
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}

const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * Past NMT papers are stored as HTML cut down by scripts/import_nmt.py to a few tags
 * without attributes and <img src>. Typesets formulas and points images to bundled files.
 */
export function richHtml(html, imageUrl, { zoom = true } = {}) {
  return html
    .replace(MATH, (_, inline, block, gather) => renderMath(unescape(inline ?? block ?? gather), inline === undefined))
    .replace(/<img src="([^"]+)">/g, (_, url) => (
      `<img src="${imageUrl(url)}" alt="Зображення до питання" data-fallback${zoom ? ' data-do="zoom"' : ''}>`))
    .replace(/<table>/g, '<div class="table"><table>')
    .replace(/<\/table>/g, '</table></div>')
    .replace(/\n/g, '<br>');
}
