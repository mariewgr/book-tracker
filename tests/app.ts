/* Lance la vraie app (index.html + src/main.ts) face à un faux Supabase en mémoire. L'« autre
   appareil » est simulé en modifiant directement la ligne du cloud (cloud.edit). Les modules de
   src/ sont importés dynamiquement : chaque lancement doit repartir d'un état neuf. */
import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';

export const ME = '11111111-1111-1111-1111-111111111111';
export type Book = Record<string, unknown> & { id: string };
export type Library = { books: Book[]; sessions: { date: string; bookId: string; pages: number }[]; meta: { updatedAt: number } } & Record<string, unknown>;
type Row = Record<string, unknown>;

export const book = (id: string, more: Row = {}): Book => ({
  id, titre: 'Livre ' + id, auteur: 'X', pages: 300, format: 'papier', statut: 'reading', progression: 0,
  pageActuelle: 0, note: 0, avis: '', dateFin: '', dateAjout: 1, sousNotes: { ecriture: 3, fin: 2 }, ...more,
});

/* Comme Postgres : le contenu est copié, et les clés du jsonb reviennent dans un autre ordre */
const jsonb = (v: unknown): unknown => Array.isArray(v) ? v.map(jsonb)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([k, x]) => [k, jsonb(x)]))
  : v;

export const cloud = {
  tables: {} as Record<string, Row[]>,
  log: [] as string[],
  down: false,
  /* appelé une fois, juste avant la prochaine écriture de la bibliothèque */
  beforeWrite: null as (() => void) | null,
  stamp: 0,
  get library() { return this.tables.bibli[0].data as Library; },
  seed(books: Book[], more: Row = {}) {
    this.tables = { bibli: [{ user_id: ME, updated_at: 'v' + ++this.stamp, data: jsonb({ books, sessions: [], shelves: [], tandems: [], ranking: [], loans: [], settings: { taille: 165, lang: 'fr' }, meta: { updatedAt: 1000 }, ...more }) }] };
    this.log = []; this.down = false; this.beforeWrite = null;
  },
  edit(change: (d: Library) => void) {
    change(this.library);
    this.library.meta = { updatedAt: Date.now() };
    this.tables.bibli[0].updated_at = 'v' + ++this.stamp;
  },
  book(id: string) { return this.library.books.find(b => b.id === id); },
};

/* Colonnes uniques de chaque table : un insert en double est refusé, comme en base */
const UNIQUE: Record<string, string[][]> = { bibli_feed: [['id'], ['user_id', 'book_id']] };
function from(table: string) {
  let op = 'select', values: Row = {}, cols = '', conflict = '', one = false;
  const filters: ((r: Row) => boolean)[] = [];
  const run = async () => {
    cloud.log.push([table, op, cols].filter(Boolean).join(':'));
    if (cloud.down) return { data: null, error: { code: '', message: 'network' } };
    if (table === 'bibli' && op !== 'select' && cloud.beforeWrite) { const f = cloud.beforeWrite; cloud.beforeWrite = null; f(); }
    const rows = cloud.tables[table] ??= [];
    let hit = rows.filter(r => filters.every(f => f(r)));
    const stored: Row = { ...jsonb(values) as Row, ...(table === 'bibli' ? { updated_at: 'v' + ++cloud.stamp } : {}) };
    if (op === 'update') hit.forEach(r => Object.assign(r, stored));
    if (op === 'delete') cloud.tables[table] = rows.filter(r => !hit.includes(r));
    if (op === 'insert' || op === 'upsert') {
      const same = (keys: string[]) => rows.find(r => keys.every(k => r[k] !== undefined && r[k] === stored[k]));
      const keys = UNIQUE[table] ?? [['user_id']];
      const target = op === 'upsert' ? same(conflict ? conflict.split(',') : keys[0]) : undefined;
      if (target) Object.assign(target, stored);
      else if (keys.some(same)) return { data: null, error: { code: '23505', message: 'duplicate' } };
      else rows.push(stored);
      hit = [target ?? stored];
    }
    const data = structuredClone(hit);
    return { data: one ? data[0] ?? null : data, error: null };
  };
  const q = {
    select(c: string) { cols = c; return q; }, insert(v: Row) { op = 'insert'; values = v; return q; },
    update(v: Row) { op = 'update'; values = v; return q; }, delete() { op = 'delete'; return q; },
    upsert(v: Row, o?: { onConflict: string }) { op = 'upsert'; values = v; conflict = o?.onConflict ?? ''; return q; },
    eq(k: string, v: unknown) { filters.push(r => r[k] === v); return q; },
    in(k: string, v: unknown[]) { filters.push(r => v.includes(r[k])); return q; },
    or: () => q, order: () => q, limit: () => q, abortSignal: () => q, maybeSingle() { one = true; return q; },
    then: (...a: Parameters<Promise<unknown>['then']>) => run().then(...a),
  };
  return q;
}
const channel = { on: () => channel, subscribe: () => channel };
const signedIn = { user: { id: ME, email: 'test@example.com' } };
/* réponse de supabase au lancement : session valide, impossible à renouveler, ou pas encore de réponse */
let auth: 'ok' | 'failed' | 'waiting' = 'ok';
/* là où supabase-js enregistre la session de l'appareil */
export const SESSION_KEY = 'sb-nfyxidwrpzeiasxdwnhn-auth-token';
const createClient = () => ({
  from, channel: () => channel, removeChannel() {},
  rpc: async () => ({ data: [], error: null }),
  auth: {
    onAuthStateChange(cb: (e: string, s: unknown) => void) { if (auth !== 'waiting') cb('INITIAL_SESSION', auth === 'ok' ? signedIn : null); },
    getSession: () => auth === 'waiting' ? new Promise(() => {}) : Promise.resolve({ data: { session: auth === 'ok' ? signedIn : null } }),
  },
});

/* Laisse passer `ms` : minuteurs de l'app (simulés) et IndexedDB (réel) avancent ensemble */
export async function settle(ms = 200) {
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(ms / 20);
    await new Promise(r => setImmediate(r));
  }
}
/* Assez long pour l'envoi automatique qui suit une modification */
export const synced = () => settle(2000);

/* sans la balise <script> : c'est openApp() qui charge src/main.ts */
const page = readFileSync('index.html', 'utf8').replace(/^[\s\S]*<body[^>]*>|<\/body>[\s\S]*$/g, '').replace(/<script[^>]*><\/script>/g, '');
let listeners: [string, EventListener][] = [];
const listen = window.addEventListener.bind(window);

/* Ouvre l'app. `fresh` : appareil neuf ; sinon le même appareil, app relancée. */
export async function openApp({ fresh = true, at = '2026-03-10T12:00:00', session = 'ok' as typeof auth } = {}) {
  auth = session;
  /* l'instance précédente ne doit plus réagir */
  if (vi.isFakeTimers()) vi.clearAllTimers();
  listeners.forEach(([t, f]) => window.removeEventListener(t, f));
  listeners = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: new Date(at) });
  window.addEventListener = ((t: string, f: EventListener) => { listeners.push([t, f]); listen(t, f); }) as typeof window.addEventListener;
  if (fresh) { globalThis.indexedDB = new IDBFactory(); localStorage.clear(); }
  sessionStorage.clear();
  document.body.innerHTML = page;
  window.supabase = { createClient };
  vi.resetModules();
  await import('../src/main');
  await settle();
}
/* Bibliothèque enregistrée sur l'appareil */
export async function local(): Promise<Library> {
  const { idbGet, dbKey } = await import('../src/core/state');
  const read = idbGet<Library>(dbKey(ME));
  await settle();
  return read;
}
/* Mise à jour rapide : « j'en suis à la page n » */
export function readTo(id: string, pageNb: number) {
  window.openQuick(id);
  (document.getElementById('q_page') as HTMLInputElement).value = String(pageNb);
  window.saveQuick(false);
}
/* Modifie un livre par son formulaire */
export function editBook(id: string, fields: Record<string, string>, statut?: string) {
  window.openInfo(id);
  document.getElementById('infoEditBtn')!.click();
  if (statut) window.segPick(document.querySelector(`#segStatut button[data-val="${statut}"]`));
  for (const [k, v] of Object.entries(fields)) (document.getElementById(k) as HTMLInputElement).value = v;
  window.toggleStatutFields();
  window.saveBook();
}
