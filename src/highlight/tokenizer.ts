// Small, dependency-free syntax highlighter for diff lines.
// Lines are coloured one at a time, but a stack of open contexts is carried from line to line so
// block comments, template literals and multi-line strings keep their colour across lines.

import type { DiffFile } from '../diff/types.ts';
import { esc } from '../shared/html.ts';
import { CONSTANTS, type CodeLang, type Lang, langFor, PRIMITIVE_TYPES } from './languages.ts';

/** Open contexts, innermost last: a block comment, template literal, `${` expression, `{` inside one, triple-quoted string, or markup tag. */
export type Context = 'block' | 'template' | 'expr' | 'brace' | 'tag' | `triple${string}`;
export type Stack = readonly Context[];

export interface Highlighted {
  html: string;
  stack: Stack;
}

const MAX_LINE = 2000; // minified / generated lines: not worth colouring
const NUMBER = /^(0[xob][\da-fA-F_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?)(n|px|r?em|%|vh|vw|ms|s|deg|fr|ch)?/;

const wrap = (cls: string, html: string): string => `<span class="sx-${cls}">${html}</span>`; // html is already escaped
const span = (cls: string, s: string): string => (cls ? wrap(cls, esc(s)) : esc(s));

export function highlightLine(text: string, stack: Stack, lang: Lang | null): Highlighted {
  if (!lang || text.length > MAX_LINE) return { html: esc(text), stack };
  switch (lang.kind) {
    case 'markdown':
      return { html: markdown(text), stack };
    case 'markup':
      return markup(text, stack, lang.blockComment);
    case 'code':
      return code(text, stack, lang);
  }
}

/** Colour every line of a file. Old and new lines carry separate state: they continue different versions of the file. */
export function highlightFile(file: DiffFile): void {
  const lang = langFor(file.path);
  for (const hunk of file.hunks) {
    let oldStack: Stack = [];
    let newStack: Stack = [];
    for (const l of hunk.lines) {
      if (l.t === 'del') ({ html: l.html, stack: oldStack } = highlightLine(l.text, oldStack, lang));
      else if (l.t === 'add') ({ html: l.html, stack: newStack } = highlightLine(l.text, newStack, lang));
      else {
        const inSync = oldStack.join() === newStack.join();
        ({ html: l.html, stack: newStack } = highlightLine(l.text, newStack, lang));
        oldStack = inSync ? newStack : highlightLine(l.text, oldStack, lang).stack;
      }
    }
  }
}

function code(text: string, stack: Stack, L: CodeLang): Highlighted {
  const st = [...stack];
  const n = text.length;
  let out = '';
  let i = 0;
  const nextNonSpace = (j: number): string | undefined => {
    while (j < n && (text[j] === ' ' || text[j] === '\t')) j++;
    return text[j];
  };
  const take = (cls: string, s: string): void => {
    out += span(cls, s);
    i += s.length;
  };

  while (i < n) {
    const top = st.at(-1);

    // Inside a context that spans lines: consume up to its end, or to the end of the line.
    if (top === 'block' || top?.startsWith('triple')) {
      const close = top === 'block' ? L.blockComment![1] : top.slice('triple'.length);
      const e = text.indexOf(close, i);
      const end = e < 0 ? n : e + close.length;
      take(top === 'block' ? 'com' : 'str', text.slice(i, end));
      if (e >= 0) st.pop();
      continue;
    }
    if (top === 'template') {
      let j = i;
      while (j < n && text[j] !== '`' && !(text[j] === '$' && text[j + 1] === '{')) j += text[j] === '\\' ? 2 : 1;
      take('str', text.slice(i, Math.min(j, n)));
      if (i >= n) continue;
      if (text[i] === '`') {
        take('str', '`');
        st.pop();
      } else {
        take('punct', '${');
        st.push('expr');
      }
      continue;
    }

    const c = text[i]!;
    const rest = text.slice(i);

    if (
      L.lineComment &&
      rest.startsWith(L.lineComment) &&
      (!L.commentNeedsSpace || i === 0 || /\s/.test(text[i - 1]!))
    ) {
      take('com', rest);
      break;
    }
    if (L.blockComment && rest.startsWith(L.blockComment[0])) {
      take('com', L.blockComment[0]);
      st.push('block');
      continue;
    }
    if (L.tripleQuotes && (rest.startsWith('"""') || rest.startsWith("'''"))) {
      st.push(`triple${rest.slice(0, 3)}`);
      take('str', rest.slice(0, 3));
      continue;
    }
    if (L.templates && c === '`') {
      take('str', '`');
      st.push('template');
      continue;
    }
    if (L.quotes?.includes(c)) {
      let j = i + 1;
      while (j < n && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      const end = Math.min(j + 1, n);
      take(L.keys && nextNonSpace(end) === ':' ? 'prop' : 'str', text.slice(i, end));
      continue;
    }
    if (top === 'expr' || top === 'brace') {
      if (c === '{') {
        st.push('brace');
        take('', '{');
        continue;
      }
      if (c === '}') {
        take(st.pop() === 'expr' ? 'punct' : '', '}');
        continue;
      }
    }
    if (L.css && c === '#') {
      const hex = rest.match(/^#[\da-fA-F]{3,8}\b/);
      if (hex) {
        take('num', hex[0]);
        continue;
      }
    }
    const prev = text[i - 1];
    if (/\d/.test(c) && !(prev && /[\w$]/.test(prev))) {
      take('num', rest.match(NUMBER)![0]);
      continue;
    }
    if (c === '@' && L.atWords) {
      const at = rest.match(/^@[\w.-]+/);
      if (at && at[0].length > 1) {
        take(L.atWords === 'keyword' ? 'kw' : 'deco', at[0]);
        continue;
      }
    }
    const ident = rest.match(L.css ? /^[A-Za-z_$][\w$-]*/ : L.yaml ? /^[A-Za-z_$][\w$.-]*/ : /^[A-Za-z_$][\w$]*/);
    if (ident) {
      const w = ident[0];
      take(identClass(w, text.slice(0, i), nextNonSpace(i + w.length), L), w);
      continue;
    }
    take('', c);
  }
  return { html: out, stack: st };
}

function identClass(w: string, before: string, after: string | undefined, L: CodeLang): string {
  if (L.yaml && after === ':' && /^\s*(- )?$/.test(before)) return 'prop';
  if (L.keywords?.has(L.caseInsensitive ? w.toLowerCase() : w)) return 'kw';
  if (CONSTANTS.has(w)) return 'const';
  if (L.css && after === ':' && /^\s*$/.test(before)) return 'attr';
  if (L.keys && after === ':') return 'prop';
  if (L.calls && after === '(') return 'fn';
  if (L.types && (/^[A-Z][a-z]/.test(w) || PRIMITIVE_TYPES.has(w))) return 'type';
  return '';
}

/** HTML, XML, Vue/Svelte/Angular templates: tags, attributes, attribute values and comments. */
function markup(text: string, stack: Stack, [open, close]: [string, string]): Highlighted {
  const st = [...stack];
  let out = '';
  let i = 0;
  const take = (cls: string, s: string): void => {
    out += span(cls, s);
    i += s.length;
  };
  while (i < text.length) {
    const top = st.at(-1);
    const rest = text.slice(i);
    if (top === 'block') {
      const e = text.indexOf(close, i);
      take('com', e < 0 ? rest : text.slice(i, e + close.length));
      if (e >= 0) st.pop();
    } else if (top === 'tag') {
      const end = rest.match(/^\/?>/);
      const quoted = rest.match(/^("[^"]*"?|'[^']*'?)/);
      const attr = rest.match(/^[^\s=>"'/]+/);
      if (end) {
        take('tag', end[0]);
        st.pop();
      } else if (quoted) take('str', quoted[0]);
      else if (attr) take('attr', attr[0]);
      else take('', rest[0]!);
    } else if (rest.startsWith(open)) {
      take('com', open);
      st.push('block');
    } else {
      const tag = rest.match(/^<\/?[A-Za-z][\w:.-]*/);
      if (tag) {
        take('tag', tag[0]);
        st.push('tag');
      } else take('', rest.match(/^[^<]+/)?.[0] ?? rest[0]!);
    }
  }
  return { html: out, stack: st };
}

function markdown(text: string): string {
  if (/^\s{0,3}#{1,6}\s/.test(text)) return span('kw', text);
  if (/^\s*```/.test(text)) return span('com', text);
  return esc(text)
    .replace(/`[^`]+`/g, (m) => wrap('str', m))
    .replace(/\*\*[^*]+\*\*/g, (m) => wrap('type', m))
    .replace(/\[[^\]]+\]\([^)]+\)/g, (m) => wrap('fn', m));
}
