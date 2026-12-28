// In-repo stub of the `obsidian` module for Vitest (vite.config.ts aliases `obsidian` to this file). It mirrors only
// the API the plugin uses, with Obsidian's names and signatures, plus test helpers: FakeVault (files in memory, mtime,
// `modify` events, writes the vault does not report), FakeEl (the HTMLElement extensions createDiv, empty, setText,
// addClass, toggleClass, plus DOM listeners with a `dispatch` helper), WorkspaceLeaf.open/detach for the view
// lifecycle, a MetadataCache that parses flat `key: value` frontmatter (quoted values unquoted, all strings; it
// answers at once, where Obsidian indexes a new note later), Workspace `file-open` (helper `fileOpen`), getLeaf
// (its openFile is recorded in `opened`) and openLinkText (recorded in `linked`; like Obsidian it creates a missing
// note, recorded in `created`), and Notice
// (recorded in `Notice.all`). Host globals Obsidian provides are
// emulated: `window` is globalThis (so window.setInterval follows vi.useFakeTimers).
// Contract: no file system, no DOM; a test drives everything through these classes.
const g = globalThis as Record<string, unknown>;
g.window ??= globalThis;

export interface EventRef { off(): void }
export interface Stat { type: 'file' | 'folder'; ctime: number; mtime: number; size: number }

/** The HTMLElement extensions of Obsidian the plugin calls, on a plain object. */
export class FakeEl {
  readonly children: FakeEl[] = [];
  readonly classes = new Set<string>();
  text = '';
  /** What getBoundingClientRect reports (test helper: the element's place on the page). */
  rect = { left: 0, top: 0, width: 300, height: 300 };
  private readonly listeners = new Map<string, Set<(e: unknown) => unknown>>();
  constructor(readonly tag = 'div') {}
  addEventListener(type: string, cb: (e: unknown) => unknown): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(cb);
  }
  removeEventListener(type: string, cb: (e: unknown) => unknown): void {
    this.listeners.get(type)?.delete(cb);
  }
  /** Fires the listeners of `type` with `e` (test helper). */
  dispatch(type: string, e: Record<string, unknown> = {}): void {
    for (const cb of [...(this.listeners.get(type) ?? [])]) cb(e);
  }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number; right: number; bottom: number } {
    const r = this.rect;
    return { ...r, right: r.left + r.width, bottom: r.top + r.height };
  }
  createDiv(o: { cls?: string; text?: string } = {}): FakeEl {
    return this.createEl('div', o);
  }
  createEl(tag: string, o: { cls?: string; text?: string } = {}): FakeEl {
    const c = new FakeEl(tag);
    if (o.cls) for (const k of o.cls.split(/\s+/)) c.classes.add(k);
    if (o.text) c.text = o.text;
    this.children.push(c);
    return c;
  }
  empty(): void {
    this.children.length = 0;
    this.text = '';
  }
  setText(s: string): void {
    this.text = s;
  }
  addClass(...c: string[]): void {
    for (const k of c) this.classes.add(k);
  }
  toggleClass(c: string, on: boolean): void {
    if (on) this.classes.add(c);
    else this.classes.delete(c);
  }
  /** Descendants with tag `tag` (test helper). */
  findAll(tag: string): FakeEl[] {
    return this.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...c.findAll(tag)]);
  }
  /** First descendant with class c (test helper). */
  find(c: string): FakeEl | null {
    for (const ch of this.children) {
      if (ch.classes.has(c)) return ch;
      const f = ch.find(c);
      if (f) return f;
    }
    return null;
  }
}

export abstract class TAbstractFile {
  path = '';
  name = '';
}

export class TFile extends TAbstractFile {
  basename = '';
  extension = '';
  stat: Stat = { type: 'file', ctime: 0, mtime: 0, size: 0 };
  constructor(path: string) {
    super();
    this.path = path;
    this.name = path.split('/').pop() ?? path;
    const dot = this.name.lastIndexOf('.');
    this.basename = dot > 0 ? this.name.slice(0, dot) : this.name;
    this.extension = dot > 0 ? this.name.slice(dot + 1) : '';
  }
}

/** A vault in memory. mtime is a counter that every write raises. */
export class FakeVault {
  private readonly files = new Map<string, { file: TFile; bytes: Uint8Array }>();
  private readonly listeners = new Set<(f: TAbstractFile) => unknown>();
  private clock = 1000;
  /** readBinary calls so far. */
  reads = 0;
  readonly adapter = {
    stat: async (path: string): Promise<Stat | null> => {
      const e = this.files.get(path);
      return e ? { ...e.file.stat } : null;
    },
  };

  /** Writes a file. Without `silent` the vault reports it (a `modify` event for an existing file). */
  write(path: string, bytes: Uint8Array, opts: { silent?: boolean } = {}): TFile {
    const old = this.files.get(path);
    const file = old?.file ?? new TFile(path);
    file.stat = { type: 'file', ctime: file.stat.ctime || this.clock, mtime: ++this.clock, size: bytes.length };
    this.files.set(path, { file, bytes: bytes.slice() });
    if (old && !opts.silent) for (const l of this.listeners) l(file);
    return file;
  }

  getFiles(): TFile[] {
    return [...this.files.values()].map((e) => e.file);
  }
  getMarkdownFiles(): TFile[] {
    return this.getFiles().filter((f) => f.extension === 'md');
  }
  /** Creates a text file; throws when the path exists (as Obsidian does). Paths are recorded in `created`. */
  async create(path: string, data: string): Promise<TFile> {
    if (this.files.has(path)) throw new Error(`File already exists: ${path}`);
    this.created.push(path);
    return this.write(path, new TextEncoder().encode(data));
  }
  /** Paths created through create (test helper). */
  readonly created: string[] = [];
  /** Text of a file (test helper). */
  text(path: string): string | null {
    const e = this.files.get(path);
    return e ? new TextDecoder().decode(e.bytes) : null;
  }
  getAbstractFileByPath(path: string): TAbstractFile | null {
    return this.files.get(path)?.file ?? null;
  }
  getFileByPath(path: string): TFile | null {
    return this.files.get(path)?.file ?? null;
  }
  async readBinary(file: TFile): Promise<ArrayBuffer> {
    this.reads++;
    const e = this.files.get(file.path);
    if (!e) throw new Error(`ENOENT: ${file.path}`);
    return e.bytes.slice().buffer;
  }
  on(name: 'modify', cb: (f: TAbstractFile) => unknown): EventRef {
    if (name !== 'modify') throw new Error(`stub: vault event ${name as string} is not emulated`);
    this.listeners.add(cb);
    return { off: () => void this.listeners.delete(cb) };
  }
  /** Registered modify listeners (test helper: the view must remove its listener on close). */
  get listenerCount(): number {
    return this.listeners.size;
  }
}

/** Frontmatter of the vault's notes, parsed from the file text on demand (flat `key: value` lines only). */
export class MetadataCache {
  constructor(private readonly vault: FakeVault) {}
  getFileCache(file: TFile): { frontmatter?: Record<string, unknown> } | null {
    const text = this.vault.text(file.path);
    if (text === null) return null;
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (!m) return {};
    const fm: Record<string, unknown> = {};
    for (const line of m[1].split(/\r?\n/)) {
      const k = line.indexOf(':');
      if (k > 0) fm[line.slice(0, k).trim()] = line.slice(k + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
    }
    return { frontmatter: fm };
  }
}

export class Workspace {
  readonly leaves: WorkspaceLeaf[] = [];
  /** Paths opened through getLeaf().openFile (test helper). */
  readonly opened: string[] = [];
  /** openLinkText calls (test helper). */
  readonly linked: string[] = [];
  private readonly fileOpenListeners = new Set<(f: TFile | null) => unknown>();
  constructor(private readonly app: App) {}
  getLeavesOfType(type: string): WorkspaceLeaf[] {
    return this.leaves.filter((l) => l.view?.getViewType() === type);
  }
  /** The first leaf of `type`, else a new one with the view the plugin registered (stub: no layout, no reveal). */
  async ensureSideLeaf(type: string): Promise<WorkspaceLeaf> {
    const have = this.getLeavesOfType(type)[0];
    if (have) return have;
    const make = this.app.viewCreators.get(type);
    if (!make) throw new Error(`stub: no view registered for ${type}`);
    const leaf = new WorkspaceLeaf(this.app);
    await leaf.open(make(leaf));
    return leaf;
  }
  on(name: 'file-open', cb: (f: TFile | null) => unknown): EventRef {
    if (name !== 'file-open') throw new Error(`stub: workspace event ${name as string} is not emulated`);
    this.fileOpenListeners.add(cb);
    return { off: () => void this.fileOpenListeners.delete(cb) };
  }
  /** Fires `file-open` (test helper). */
  fileOpen(f: TFile | null): void {
    for (const cb of [...this.fileOpenListeners]) cb(f);
  }
  /** The leaf a file opens in (stub: one that records the path). */
  getLeaf(_newLeaf?: boolean): { openFile(file: TFile): Promise<void> } {
    return { openFile: async (file: TFile) => void this.opened.push(file.path) };
  }
  /** Records the link; like Obsidian, a link to a missing note creates it. */
  async openLinkText(linktext: string, _sourcePath: string, _newLeaf?: boolean): Promise<void> {
    this.linked.push(linktext);
    const path = linktext.endsWith('.md') ? linktext : `${linktext}.md`;
    if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.create(path, '');
  }
}

export class App {
  readonly vault = new FakeVault();
  readonly metadataCache = new MetadataCache(this.vault);
  readonly workspace: Workspace = new Workspace(this);
  /** View creators registered by plugins (stub: what ensureSideLeaf opens). */
  readonly viewCreators = new Map<string, (leaf: WorkspaceLeaf) => ItemView>();
}

/** A notice; every one made is recorded in Notice.all (test helper). */
export class Notice {
  static readonly all: Notice[] = [];
  readonly containerEl = new FakeEl();
  readonly messageEl = this.containerEl.createDiv({ cls: 'notice-message' });
  hidden = false;
  constructor(message: string, readonly duration?: number) {
    this.messageEl.text = message;
    Notice.all.push(this);
  }
  setMessage(m: string): this {
    this.messageEl.text = m;
    return this;
  }
  hide(): void {
    this.hidden = true;
  }
}

export class Component {
  private readonly cleanups: (() => void)[] = [];
  registerEvent(ref: EventRef): void {
    this.cleanups.push(() => ref.off());
  }
  registerInterval(id: number): number {
    this.cleanups.push(() => clearInterval(id));
    return id;
  }
  register(cb: () => unknown): void {
    this.cleanups.push(() => void cb());
  }
  registerDomEvent(el: FakeEl, type: string, cb: (e: never) => unknown): void {
    const f = cb as (e: unknown) => unknown;
    el.addEventListener(type, f);
    this.cleanups.push(() => el.removeEventListener(type, f));
  }
  /** Runs the cleanups (Obsidian: on unload). */
  unload(): void {
    for (const c of this.cleanups.splice(0)) c();
  }
}

export class WorkspaceLeaf {
  view: ItemView | null = null;
  constructor(readonly app: App) {}
  async loadIfDeferred(): Promise<void> {}
  /** Opens a view in this leaf (test helper; Obsidian: setViewState). */
  async open(view: ItemView): Promise<void> {
    this.view = view;
    this.app.workspace.leaves.push(this);
    await view.onOpen();
  }
  /** Closes the leaf: onClose, then the view's registered cleanups. */
  async detach(): Promise<void> {
    const v = this.view;
    if (!v) return;
    await v.onClose();
    v.unload();
    this.view = null;
    this.app.workspace.leaves.splice(this.app.workspace.leaves.indexOf(this), 1);
  }
}

export abstract class ItemView extends Component {
  readonly app: App;
  readonly containerEl = new FakeEl();
  readonly contentEl: FakeEl;
  constructor(readonly leaf: WorkspaceLeaf) {
    super();
    this.app = leaf.app;
    this.contentEl = this.containerEl.createDiv({ cls: 'view-content' });
  }
  abstract getViewType(): string;
  abstract getDisplayText(): string;
  getIcon(): string {
    return '';
  }
  async onOpen(): Promise<void> {}
  async onClose(): Promise<void> {}
}

/** Plugin with the registration calls recorded (test helpers: views, ribbon, commands, settingTabs, data). */
export class Plugin extends Component {
  readonly views = new Map<string, (leaf: WorkspaceLeaf) => ItemView>();
  readonly ribbon: { icon: string; title: string; callback: () => unknown }[] = [];
  readonly commands: { id: string; name: string; callback?: () => unknown }[] = [];
  readonly settingTabs: PluginSettingTab[] = [];
  /** What loadData returns and saveData stores (data.json). */
  data: unknown = null;
  readonly protocolHandlers = new Map<string, (p: Record<string, string>) => unknown>();
  constructor(readonly app: App, readonly manifest: unknown = {}) {
    super();
  }
  registerView(type: string, creator: (leaf: WorkspaceLeaf) => ItemView): void {
    this.views.set(type, creator);
    this.app.viewCreators.set(type, creator);
  }
  registerObsidianProtocolHandler(action: string, handler: (p: Record<string, string>) => unknown): void {
    this.protocolHandlers.set(action, handler);
  }
  addRibbonIcon(icon: string, title: string, callback: () => unknown): FakeEl {
    this.ribbon.push({ icon, title, callback });
    return new FakeEl();
  }
  addCommand(c: { id: string; name: string; callback?: () => unknown }): typeof c {
    this.commands.push(c);
    return c;
  }
  addSettingTab(tab: PluginSettingTab): void {
    this.settingTabs.push(tab);
  }
  async loadData(): Promise<unknown> {
    return this.data === null ? null : JSON.parse(JSON.stringify(this.data));
  }
  async saveData(d: unknown): Promise<void> {
    this.data = JSON.parse(JSON.stringify(d));
  }
}

export class PluginSettingTab {
  readonly containerEl = new FakeEl();
  constructor(readonly app: App, readonly plugin: Plugin) {}
}

/** A text field; type() is the test helper that fires onChange as a keystroke would. */
export class TextComponent {
  value = '';
  placeholder = '';
  private change: ((v: string) => unknown) | null = null;
  setPlaceholder(p: string): this { this.placeholder = p; return this; }
  setValue(v: string): this { this.value = v; return this; }
  getValue(): string { return this.value; }
  onChange(cb: (v: string) => unknown): this { this.change = cb; return this; }
  type(v: string): void { this.value = v; this.change?.(v); }
}

/** A toggle; flip() is the test helper that fires onChange as a click would. */
export class ToggleComponent {
  value = false;
  private change: ((v: boolean) => unknown) | null = null;
  setValue(v: boolean): this { this.value = v; return this; }
  getValue(): boolean { return this.value; }
  onChange(cb: (v: boolean) => unknown): this { this.change = cb; return this; }
  flip(): void { this.value = !this.value; this.change?.(this.value); }
}

/** Records name, description and text fields (test helper: Setting.all, the settings made so far). */
export class Setting {
  static readonly all: Setting[] = [];
  name = '';
  desc = '';
  readonly texts: TextComponent[] = [];
  readonly toggles: ToggleComponent[] = [];
  constructor(readonly containerEl: FakeEl) {
    Setting.all.push(this);
  }
  setName(n: string): this { this.name = n; return this; }
  setDesc(d: string): this { this.desc = d; return this; }
  addText(cb: (t: TextComponent) => unknown): this {
    const t = new TextComponent();
    this.texts.push(t);
    cb(t);
    return this;
  }
  addToggle(cb: (t: ToggleComponent) => unknown): this {
    const t = new ToggleComponent();
    this.toggles.push(t);
    cb(t);
    return this;
  }
}

let language = 'en';
/** Obsidian's UI language; setLanguage is a test helper. */
export const getLanguage = (): string => language;
export const setLanguage = (l: string): void => void (language = l);
