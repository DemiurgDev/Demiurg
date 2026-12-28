// Finds user-visible string literals that are not the text of a t() call. Contract: findUnwrapped(source) returns
// [{ line, text }] from the syntax tree (Vite's parser), so comments and types do not count. A literal is reported
// (a) in a user-text position (a label/tip/title/… property, textContent, fillText, append, push, the text of
// el(tag, cls, text), …, or a template with ${} handed to t()) if it has a letter,
// (b) anywhere else if it reads like prose: a capitalised word, an umlaut, two words, or the unit AE.
// Markup is judged by what it shows: tags (but not their title, alt, aria-label), entities, placeholders and the
// units °C, W/m², g/cm³ do not count. Never text: class names of el(), operands of a comparison, CSS selectors.
// Not found: a single lowercase German word without umlaut that reaches the screen through a return value or a
// variable. Unit symbols, formulas and the language names of the header switch, which are the same in both languages,
// are listed in NEUTRAL.
import { parseAst } from 'vite';

const NEUTRAL = new Set(['R', 'R⊕', 'M☉', 'L☉', 'g', 'h', 'd', 'a', 'km', 'lx', '°C', 'g/cm³', 'W/m²', 'W/m²K', 'W·a/m²K', '% max', 'OLR A', 'OLR B', 'D ∝ R⁻¹', 'Köppen', 'Demiurg: {}', 'Demiurg: {}: {}', 'CSV', 'Welten/Beispiel.world', 'i', 'English', 'Deutsch']);
const TEXT_KEYS = new Set(['label', 'tip', 'title', 'hint', 'text', 'unit', 'valueLabel', 'yLabel']);
const TEXT_PROPS = new Set(['textContent', 'innerText', 'innerHTML', 'title', 'placeholder', 'ariaLabel', 'alt']);
const TEXT_ATTRS = new Set(['title', 'placeholder', 'alt', 'aria-label']);
const TEXT_CALLS = new Set(['push', 'append', 'prepend', 'fillText', 'strokeText', 'showTip', 'alert', 'confirm', 'createTextNode']);
/** Assignments whose strings are never read by the user: CSS, canvas state, class names. */
const CODE_PROPS = new Set(['font', 'fillStyle', 'strokeStyle', 'className', 'cssText', 'textAlign', 'textBaseline']);
const PROSE = /(^|[^\p{L}])\p{Lu}\p{Ll}|[äöüßÄÖÜ]|\p{L}{3,}\s+\p{L}{3,}|(^|[^\p{L}])AE(?!\p{L})/u;
/** Expression nodes through which a literal still belongs to the surrounding position. */
const THROUGH = new Set(['ConditionalExpression', 'LogicalExpression', 'BinaryExpression', 'ArrayExpression', 'TemplateLiteral', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression']);

const COMPARE = new Set(['==', '===', '!=', '!==']);

const SELECTOR_CALLS = new Set(['querySelector', 'querySelectorAll', 'closest', 'matches']);
const SHOWN_ATTRS = /(?:title|alt|aria-label|placeholder)="([^"]*)"/g;
/** What a user would read of a literal. */
const visible = (text) =>
  text
    .replace(/<[^<>]*>/g, (tag) => ` ${[...tag.matchAll(SHOWN_ATTRS)].map((m) => m[1]).join(' ')} `)
    .replace(/\{\}|&#?\w+;|°C|W\/m²|g\/cm³/g, ' ')
    .trim();

const nameOf = (n) => (n?.type === 'Identifier' ? n.name : n?.type === 'Literal' ? String(n.value) : n?.type === 'MemberExpression' ? nameOf(n.property) : undefined);

/** 'skip' (never shown), 'text' (shown to the user) or 'other', from the chain of ancestors (nearest last). */
function position(node, chain) {
  let child = node;
  for (let i = chain.length - 1; i >= 0; i--) {
    const p = chain[i];
    if (p.type.startsWith('TS') && !THROUGH.has(p.type)) return 'skip';
    if (p.type === 'ImportDeclaration' || p.type === 'ImportExpression' || p.type.startsWith('Export') && p.source === child) return 'skip';
    if (p.type === 'Property' || p.type === 'PropertyDefinition') {
      if (p.key === child && !p.computed) return 'skip';
      return TEXT_KEYS.has(nameOf(p.key)) ? 'text' : 'other';
    }
    if (p.type === 'AssignmentExpression') {
      const prop = nameOf(p.left);
      if (CODE_PROPS.has(prop) || (p.left.type === 'MemberExpression' && ['style', 'dataset'].includes(nameOf(p.left.object)))) return 'skip';
      return TEXT_PROPS.has(prop) ? 'text' : 'other';
    }
    // a string that is only compared with is never shown
    if (p.type === 'BinaryExpression' && COMPARE.has(p.operator)) return 'skip';
    if (p.type === 'CallExpression') {
      const callee = nameOf(p.callee);
      if (SELECTOR_CALLS.has(callee)) return 'skip';
      // the class names of el(tag, cls, text)
      if (callee === 'el' && p.arguments.indexOf(child) === 1) return 'skip';
      // only a fixed string as the direct first argument of t() is looked up in the dictionary
      if (p.callee.type === 'Identifier' && callee === 't' && p.arguments[0] === node) return node.expressions?.length ? 'text' : 'skip';
      if (callee === 'el' && p.arguments.indexOf(child) === 2) return 'text';
      if (callee === 'setAttribute' && p.arguments[1] === child) return TEXT_ATTRS.has(p.arguments[0].value) ? 'text' : 'other';
      return TEXT_CALLS.has(callee) ? 'text' : 'other';
    }
    if (!THROUGH.has(p.type)) return 'other';
    child = p;
  }
  return 'other';
}

export function findUnwrapped(source) {
  const out = [];
  const lineOf = (pos) => source.slice(0, pos).split('\n').length;
  const chain = [];
  const visit = (node) => {
    const isString = node.type === 'Literal' && typeof node.value === 'string';
    if (isString || node.type === 'TemplateLiteral') {
      const text = isString ? node.value : node.quasis.map((q) => q.value.cooked ?? q.value.raw).join('{}');
      const shown = visible(text);
      const where = /\p{L}/u.test(shown) && !NEUTRAL.has(text) && !NEUTRAL.has(shown) ? position(node, chain) : 'skip';
      if (where === 'text' || (where === 'other' && PROSE.test(shown))) out.push({ line: lineOf(node.start), text });
    }
    chain.push(node);
    for (const key of Object.keys(node)) {
      const v = node[key];
      for (const c of Array.isArray(v) ? v : [v]) if (c && typeof c.type === 'string') visit(c);
    }
    chain.pop();
  };
  visit(parseAst(source, { lang: 'ts' }));
  return out;
}
