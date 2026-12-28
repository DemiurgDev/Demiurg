// Links between notes and regions (countries), without Obsidian: which region a note claims, which note belongs to
// a region, which region lies under a point of the globe, and where a new note for a region goes.
// Contract: no DOM, no Obsidian API, no writing; nothing here throws on odd input (unknown property values, empty
// names, regions without cells). Ambiguity is never silent: every function that picks the first of several
// candidates says so in `warning` (a user-facing text through t(); the plugin shows it once as a notice).
// - A note claims a region through its frontmatter property (default `demiurg-region`), else through its basename.
//   The property wins: when it has a value, the basename is not consulted, and a value that names no region is a
//   miss (with a warning). An empty property (`demiurg-region:` in a template, null in Obsidian) counts as unset.
// - A key (property value, basename, protocol parameter) matches a region id exactly first, else a region name,
//   ignoring case and surrounding spaces. Several regions of the same name: the first in the world's order.
// - The note of a region: notes claiming it by property before notes claiming it by name, each in path order.
import { t } from '../src/i18n/t';
import { cellAt, makeGrid } from '../src/map';
import type { Region, WorldDoc } from '../src/world';

/** Default frontmatter property through which a note claims a region. */
export const DEFAULT_REGION_PROPERTY = 'demiurg-region';

/** What the link functions need to know of a note. */
export interface NoteRef {
  path: string;
  basename: string;
  /** Parsed frontmatter, or null/undefined when the note has none. */
  frontmatter?: Record<string, unknown> | null;
}

export interface RegionMatch {
  region: Region | null;
  /** How the note claims it: through the property, through its basename, or not at all. */
  via: 'property' | 'name' | null;
  warning?: string;
}

/** Comparison form of a name: trimmed, Unicode NFC, lower case (locale-independent). */
const fold = (s: string): string => s.trim().normalize('NFC').toLowerCase();

/** The region a key names: an exact id first, else a name ignoring case (the first of several, with a warning). */
export function regionByKey(regions: readonly Region[], key: string): { region: Region | null; warning?: string } {
  const k = key.trim();
  if (!k) return { region: null };
  const byId = regions.find((r) => r.id === k);
  if (byId) return { region: byId };
  const f = fold(k);
  const named = regions.filter((r) => fold(r.name) === f);
  if (named.length > 1) {
    return { region: named[0], warning: t('„{key}“ benennt {n} Länder ({ids}); verwendet wird {id}. Eindeutig ist nur die Kennung.', { key: k, n: String(named.length), ids: named.map((r) => r.id).join(', '), id: named[0].id }) };
  }
  return { region: named[0] ?? null };
}

/**
 * The property value of a note as a key, or null when unset or empty. A string or number is the key; a one-element
 * list counts as its element; any other value is returned as JSON (it names no region, so it gives a warning).
 */
function propertyKey(fm: Record<string, unknown> | null | undefined, property: string): string | null {
  if (!fm || !(property in fm)) return null;
  let v = fm[property];
  if (Array.isArray(v) && v.length === 1) v = v[0];
  if (v === null || v === undefined || (Array.isArray(v) && !v.length)) return null;
  if (typeof v === 'string') return v.trim() ? v : null;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return JSON.stringify(v) ?? null;
}

/** The region a note claims (see the header for the order). */
export function resolveRegion(note: NoteRef, regions: readonly Region[], property = DEFAULT_REGION_PROPERTY): RegionMatch {
  const key = propertyKey(note.frontmatter, property);
  if (key !== null) {
    const r = regionByKey(regions, key);
    if (r.region) return { region: r.region, via: 'property', warning: r.warning && `${note.path}: ${r.warning}` };
    return { region: null, via: null, warning: `${note.path}: ${t('{prop} „{key}“ benennt kein Land dieser Welt.', { prop: property, key: key.trim() })}` };
  }
  const r = regionByKey(regions, note.basename);
  return { region: r.region, via: r.region ? 'name' : null, warning: r.warning && `${note.path}: ${r.warning}` };
}

/** The note of a region: by property before by name, in path order; several give the first and a warning. */
export function noteForRegion(region: Region, notes: readonly NoteRef[], regions: readonly Region[], property = DEFAULT_REGION_PROPERTY): { path: string | null; warning?: string } {
  const claims: { path: string; rank: number }[] = [];
  for (const n of notes) {
    const m = resolveRegion(n, regions, property);
    if (m.region === region) claims.push({ path: n.path, rank: m.via === 'property' ? 0 : 1 });
  }
  if (!claims.length) return { path: null };
  claims.sort((a, b) => a.rank - b.rank || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const path = claims[0].path;
  if (claims.length === 1) return { path };
  return { path, warning: t('{n} Notizen beanspruchen das Land {id} ({paths}); verwendet wird {path}.', { n: String(claims.length), id: region.id, paths: claims.map((c) => c.path).join(', '), path }) };
}

/** The region under a point of the globe, or null (sea of no country, a raster value no region lists). */
export function regionAt(doc: WorldDoc, latDeg: number, lonDeg: number): Region | null {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return null;
  const v = doc.regionMap[cellAt(makeGrid(doc.width, doc.height), latDeg, lonDeg).index];
  return v ? doc.regions.find((r) => r.index === v) ?? null : null;
}

/** Characters Obsidian does not allow in a file name (and the link syntax characters). */
const BAD_NAME = /[\\/:*?"<>|#^[\]]/g;

/**
 * Vault path of a new note for a region: `<folder>/<name>.md`, the name cleaned of characters a file name cannot
 * hold (the id when nothing is left), with ` 2`, ` 3`, ... when the path is taken.
 */
export function newNotePath(region: Region, folder: string, exists: (path: string) => boolean): string {
  const base = region.name.replace(BAD_NAME, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '') || region.id;
  const dir = folder.replace(/^\/+|\/+$/g, '');
  const at = (n: number) => `${dir ? `${dir}/` : ''}${base}${n > 1 ? ` ${n}` : ''}.md`;
  let n = 1;
  while (exists(at(n))) n++;
  return at(n);
}

/** A YAML scalar that stays a string: plain only for names of letters, digits, `_` and `-` not starting with a digit. */
const yamlString = (s: string): string => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(s) && !/^(?:true|false|null|yes|no|on|off|y|n)$/i.test(s) ? s : JSON.stringify(s));

/**
 * Text of a new region note: the claiming property in the frontmatter and the name as heading. The id is always
 * quoted (a slug such as `007` or `1e5` would read as a number), the property only when YAML needs it.
 */
export function newNoteText(region: Region, property = DEFAULT_REGION_PROPERTY): string {
  return `---\n${yamlString(property)}: ${JSON.stringify(region.id)}\n---\n# ${region.name}\n`;
}

/** Folder of a vault path ('' for the vault root). */
export function folderOf(path: string): string {
  const k = path.lastIndexOf('/');
  return k > 0 ? path.slice(0, k) : '';
}
