// i18n core. Contract: gettext style. The German source text is the key: t('deutscher Text', params).
// German is the default language; English comes from the dictionary in en.ts and falls back to the
// German text when an entry is missing (npm run i18n:check reports such gaps for migrated files).
// The language is fixed at page load: ?lang=de|en wins, then navigator.language, then German. There is no
// live switch, so views do not need to re-render. Parameters are written {name} and filled from params.
import { EN } from './en';

export type Lang = 'de' | 'en';

/** Pure resolution of the language from a query string and a browser language tag (testable without DOM). */
export function resolveLang(search: string, navLang: string | undefined): Lang {
  const q = new URLSearchParams(search).get('lang')?.toLowerCase();
  if (q === 'de' || q === 'en') return q;
  const n = (navLang ?? '').toLowerCase();
  if (n.startsWith('en')) return 'en';
  return 'de';
}

let lang: Lang = resolveLang(
  typeof location !== 'undefined' ? location.search : '',
  typeof navigator !== 'undefined' ? navigator.language : undefined,
);

export const getLang = (): Lang => lang;

/** Tests, tools and the Obsidian plugin (which follows Obsidian's language); the app picks its language once at load. */
export function setLang(l: Lang): void {
  lang = l;
}

/** BCP 47 tag for Intl formatting in the current language. */
export const localeTag = (): string => (lang === 'en' ? 'en-US' : 'de-DE');

export type Params = Record<string, string | number>;

/** Translate a German source text. Unknown English entries fall back to the German text. */
export function t(de: string, params?: Params): string {
  // own keys only: a text from a file may be "constructor"
  const s = lang === 'en' && Object.hasOwn(EN, de) ? EN[de] : de;
  return params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : s;
}
