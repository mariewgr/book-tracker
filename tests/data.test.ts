import { beforeEach, describe, expect, it } from 'vitest';
import { mergeBackup } from '../src/core/merge';
import { mergeLibraries } from '../src/core/sync-merge';
import { book, cloud, openApp, type Book } from './app';

const library = (books: Book[], more = {}) => ({
  books, sessions: [], shelves: [], tandems: [], loans: [], ranking: [] as { type: string; id: string }[],
  settings: { taille: 165 }, profile: { friendCode: '' }, discover: { rejected: [] as string[] }, meta: { updatedAt: 0 }, ...more,
});
const rank = (...ids: string[]) => ids.map(id => ({ type: 'book', id }));

describe('fusion de deux appareils', () => {
  it('garde l\'ordre du classement changé d\'un côté et l\'ajout fait de l\'autre', () => {
    const base = library([], { ranking: rank('a', 'b', 'c') });
    const mine = library([], { ranking: rank('c', 'a', 'b') });
    const theirs = library([], { ranking: rank('a', 'b', 'c', 'd') });
    for (const merged of [mergeLibraries(base, mine, theirs), mergeLibraries(base, theirs, mine)])
      expect(merged.ranking).toEqual(rank('c', 'a', 'b', 'd'));
  });

  it('en cas de conflit sur la même information, la dernière sauvegarde gagne', () => {
    const base = library([book('a', { note: 1 })]);
    const older = library([book('a', { note: 2 })], { meta: { updatedAt: 10 } });
    const newer = library([book('a', { note: 3 })], { meta: { updatedAt: 20 } });
    expect(mergeLibraries(base, older, newer).books[0].note).toBe(3);
    expect(mergeLibraries(base, newer, older).books[0].note).toBe(3);
  });

  it('garde le code ami du cloud et tous les livres écartés', () => {
    const merged = mergeLibraries(library([]),
      library([], { profile: { friendCode: 'NOUVEA' }, discover: { rejected: ['x'] }, meta: { updatedAt: 9 } }),
      library([], { profile: { friendCode: 'CONNUE' }, discover: { rejected: ['y'] } }));
    expect(merged.profile.friendCode).toBe('CONNUE');
    expect(merged.discover.rejected.sort()).toEqual(['x', 'y']);
  });
});

describe('import d\'une sauvegarde', () => {
  it('met à jour et ajoute, sans effacer ce que la sauvegarde laisse vide', () => {
    const db = library([book('a', { avis: 'À garder' }), book('ici')]);
    const result = mergeBackup(db, { books: [book('a', { avis: '', note: 4 }), book('neuf')] });
    expect(result).toEqual({ added: 1, updated: 1 });
    expect(db.books.map(b => b.id)).toEqual(['a', 'ici', 'neuf']);
    expect(db.books[0]).toMatchObject({ avis: 'À garder', note: 4 });
  });

  it('reconnaît un livre ressaisi à la main et lui rattache son journal', () => {
    const db = library([book('nouvelId', { titre: 'L\'Épée de vérité' })]);
    mergeBackup(db, { books: [book('ancienId', { titre: 'L’epee de Verite' })], sessions: [{ id: 's', date: '2026-01-01', bookId: 'ancienId', pages: 12 }] });
    expect(db.books).toHaveLength(1);
    expect(db.sessions).toMatchObject([{ bookId: 'nouvelId', pages: 12 }]);
  });
});

describe('relectures sur deux appareils', () => {
  it('une relecture ajoutée de chaque côté : les deux sont gardées, une suppression aussi', () => {
    const past = (...ids: string[]) => ids.map(id => ({ id, fin: '2020-01-01', note: 3 }));
    const lib = (...ids: string[]) => library([book('a', { statut: 'done', lectures: past(...ids) })]);
    expect(mergeLibraries(lib('1'), lib('1', '2'), lib('1', '3')).books[0].lectures.map((r: { id: string }) => r.id).sort()).toEqual(['1', '2', '3']);
    expect(mergeLibraries(lib('1', '2'), lib('1', '2', '3'), lib('2')).books[0].lectures.map((r: { id: string }) => r.id).sort()).toEqual(['2', '3']);
  });
});

describe('profil reçu d\'un autre compte', () => {
  beforeEach(async () => { cloud.seed([]); await openApp(); });

  it('n\'introduit aucun code dans la page', async () => {
    const { cleanSections, sectionHTML } = await import('../src/pages/profile-visitor'); /* a besoin de la page chargée */
    const evil = '"><img src=x onerror="pwned()"><script>pwned()</script>';
    const b = { id: evil, titre: evil, auteur: evil, couverture: evil, spine: evil, synopsis: evil, pages: evil, progression: '0%" onload="pwned()' };
    const box = document.createElement('div');
    box.innerHTML = cleanSections([
      { key: 'reading', books: [b, null, 3] }, { key: 'stats', total: evil, pages: evil, avg: evil }, { key: 'pal', books: [b] },
      { key: 'shelves', shelves: [{ nom: evil, rows: evil, items: [{ mode: 'cover', book: b }, { mode: 'spine', book: b }, { mode: 'pile', book: b }, { deco: true, kind: 'constructor' }] }] },
      { key: 'badges', reached: [0, 99, evil] }, { key: evil },
    ]).map(sectionHTML).join('');
    expect(box.querySelectorAll('h2')).toHaveLength(5);
    expect(box.querySelector('script')).toBeNull();
    const handlers = [...box.querySelectorAll('*')].flatMap(el => [...el.attributes].filter(a => a.name.startsWith('on')).map(a => a.value));
    expect(handlers.filter(h => h.includes('pwned'))).toEqual([]);
    expect(box.textContent).toContain('<script>');
  });
});
