import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as CsvImport from '../src/pages/csv-import';
import { book, cloud, openApp, settle, synced, type Book } from './app';

type Reading = { fin: string; note: number };
/* Lignes au format réel des deux services */
const GR_HEAD = 'Book Id,Title,Author,Author l-f,Additional Authors,ISBN,ISBN13,My Rating,Average Rating,Publisher,Binding,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Bookshelves,Bookshelves with positions,Exclusive Shelf,My Review,Spoiler,Private Notes,Read Count,Owned Copies';
const gr = (o: Partial<Record<'id' | 'title' | 'author' | 'isbn' | 'rating' | 'binding' | 'pages' | 'read' | 'added' | 'shelves' | 'shelf' | 'review' | 'count' | 'owned', string>>) =>
  [o.id ?? '1', o.title ?? 'Titre', o.author ?? 'Auteur', '', '', '"=""0142402494"""', o.isbn ?? '"=""9780142402498"""', o.rating ?? '0', '4.13', 'Puffin', o.binding ?? 'Paperback', o.pages ?? '160', '2005', '1945',
    o.read ?? '', o.added ?? '2020/12/13', o.shelves ?? '', '', o.shelf ?? 'to-read', o.review ?? '', '', '', o.count ?? '0', o.owned ?? '0'].join(',');
const goodreads = (...rows: string[]) => [GR_HEAD, ...rows].join('\n') + '\n';
const SG_HEAD = 'Title,Authors,Contributors,ISBN/UID,Format,Read Status,Date Added,Last Date Read,Dates Read,Read Count,Moods,Pace,Character- or Plot-Driven?,Strong Character Development?,Loveable Characters?,Diverse Characters?,Flawed Characters?,Star Rating,Review,Content Warnings,Content Warning Description,Tags,Owned?';
const storygraph = (...rows: string[]) => [SG_HEAD, ...rows].join('\n');

let lib: typeof CsvImport; /* a besoin de la page chargée */
const parse = (csv: string) => lib.readCsv(csv)!;
const past = (b: Book) => (b.lectures as Reading[]).map(r => r.fin).sort();

beforeEach(async () => {
  cloud.seed([]);
  await openApp();
  lib = await import('../src/pages/csv-import');
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('lecture du fichier Goodreads', () => {
  it('reconnaît titre, saga, ISBN, format, note et avis', () => {
    const { source, books } = parse(goodreads(gr({ id: '19302', title: '"Pippi Longstocking (Pippi Långstrump, #1)"', author: 'Astrid   Lindgren', rating: '4', binding: 'Kindle Edition',
      shelf: 'read', read: '2021/10/22', count: '1', review: '"Génial, <i>vraiment</i> !<br/>L\'""amie"" &amp; moi\nsur deux lignes"' })));
    expect(source).toBe('Goodreads');
    expect(books).toHaveLength(1);
    expect(books[0]).toMatchObject({ id: 'gr19302', titre: 'Pippi Longstocking', saga: 'Pippi Långstrump', tome: 1, auteur: 'Astrid Lindgren', isbn: '9780142402498', format: 'numerique',
      note: 4, pages: 160, statut: 'done', dateFin: '2021-10-22', progression: 100, avis: 'Génial, vraiment !\nL\'"amie" & moi\nsur deux lignes' });
    expect(new Date(books[0].dateAjout).getFullYear()).toBe(2020);
  });

  it('comprend les autres écritures de titre et d\'ISBN', () => {
    const { books } = parse(goodreads(
      gr({ title: 'Coffret (Saga #1-3)', isbn: '="9780142402498"' }), gr({ title: '"Novella (Univers, #1.5; Autre, #4)"', isbn: '="' + '"' }),
      gr({ title: 'Le Horla (édition illustrée)' })));
    expect(books.map(b => [b.titre, b.saga, b.tome, b.isbn])).toEqual([
      ['Coffret', 'Saga', 0, '9780142402498'], ['Novella', 'Univers', 1.5, '0142402494'], ['Le Horla (édition illustrée)', '', 0, '9780142402498']]);
  });

  it('retrouve statuts et relectures', () => {
    const { books } = parse(goodreads(
      gr({ title: 'Relu', shelf: 'read', read: '2022/05/01', count: '3' }), gr({ title: 'Sans date', shelf: 'read', count: '1' }),
      gr({ title: 'En cours', shelf: 'currently-reading', count: '1' }), gr({ title: 'Abandonné', shelf: 'read', shelves: '"dnf, fantasy"', count: '1' }),
      gr({ title: 'Étagère perso', shelf: 'abandoned' }), gr({ title: 'À lire' })));
    expect(books.map(b => [b.titre, b.statut, b.dateFin, past(b).length])).toEqual([
      ['Relu', 'done', '2022-05-01', 2], ['Sans date', 'done', '', 0], ['En cours', 'reading', '', 0], ['Abandonné', 'dnf', '', 0], ['Étagère perso', 'dnf', '', 0], ['À lire', 'tbr', '', 0]]);
    expect(books[3].genre).toBe('Fantasy');
  });

  it('ne devine la possession que si elle est renseignée quelque part', () => {
    const vague = parse(goodreads(gr({ title: 'A' }), gr({ title: 'Lu', shelf: 'read' }), gr({ title: 'B', shelves: '"to-read, to-buy"' })));
    expect(vague.unsure.map(b => b.titre)).toEqual(['A']);
    expect(vague.books.map(b => b.possession)).toEqual(['', '', 'envie']);
    const known = parse(goodreads(gr({ title: 'A', owned: '1' }), gr({ title: 'B' }), gr({ title: 'Lu', shelf: 'read' })));
    expect(known.unsure).toEqual([]);
    expect(known.books.map(b => b.possession)).toEqual(['', 'envie', 'non']);
  });
});

describe('lecture du fichier StoryGraph', () => {
  it('retrouve statuts, relectures datées et notes en quarts d\'étoile', () => {
    const { source, books } = parse(storygraph(
      'The Blade Itself,Joe Abercrombie,"",9780575079793,digital,read,2021/01/01,2021/02/09,2021/01/20-2021/02/09,1,"",,,,,,,4.5,Grim and funny.,"",,"fantasy",No',
      'Kindle Only,Some Author,"",B0851JCZYV,digital,read,2025/07/01,2025/07/16,2025/07/16,1,"",,,,,,,,,"",,"",No',
      'Re-read,"Third Author, Fourth Author","",9781111111111,audio,read,2021/09/01,2022/11/28,"2022/10/29-2022/11/28, 2021/09/14",3,"",,,,,,,5.0,,"",,"",No',
      'Current,Fourth Author,"",9782222222222,hardcover,currently-reading,2026/07/15,2024-01-02,"2026/07/20-, 2024/01/01-2024/01/02",1,"",,,,,,,,,"",,"",No',
      'Dnf,Sixth Author,"",9784444444444,digital,did-not-finish,2024/05/05,"","",0,"",,,,,,,,,"",,"",No',
      'Tagged,Seventh Author,"","",,,"","","",,"",,,,,,,,,"",,"management, spanish",No'));
    expect(source).toBe('StoryGraph');
    expect(books.map(b => [b.titre, b.statut, b.dateFin, b.note, b.isbn])).toEqual([
      ['The Blade Itself', 'done', '2021-02-09', 5, '9780575079793'], ['Kindle Only', 'done', '2025-07-16', 0, ''], ['Re-read', 'done', '2022-11-28', 5, '9781111111111'],
      ['Current', 'reading', '', 0, '9782222222222'], ['Dnf', 'dnf', '', 0, '9784444444444'], ['Tagged', 'tbr', '', 0, '']]);
    expect(past(books[2])).toEqual(['', '2021-09-14']);
    expect(past(books[3])).toEqual(['2024-01-02']);
    expect(books[2]).toMatchObject({ auteur: 'Third Author, Fourth Author', format: 'audio' });
  });

  it('donne un identifiant différent à chaque livre d\'un gros fichier', () => {
    const rows = Array.from({ length: 3000 }, (_, i) => `Livre ${i},Auteur,,,paperback,to-read,2024/01/01,,,0,,,,,,,,,,,,,No`);
    expect(new Set(parse(storygraph(...rows)).books.map(b => b.id)).size).toBe(3000);
  });
});

it('ignore un fichier d\'une autre origine', () => {
  expect(lib.readCsv('Nom,Prénom\nA,B')).toBeNull();
  expect(lib.readCsv('{"books":[{"titre":"Title, Exclusive Shelf"}]}')).toBeNull();
  expect(lib.readCsv('')).toBeNull();
});

describe('ajout à une bibliothèque existante', () => {
  const complete = (current: Book[], csv: string) => ({ ...lib.completeLibrary(current, parse(csv).books), current });

  it('complète sans rien remplacer, même si l\'auteur est écrit autrement', () => {
    const mine = book('mien', { titre: 'Pippi longstocking', auteur: 'Lindgren, Astrid', statut: 'done', dateFin: '2021-10-25', note: 2, avis: 'Mon avis', pages: 0 });
    const { added, updated, current } = complete([mine], goodreads(gr({ title: '"Pippi Longstocking (Pippi, #1)"', author: 'Astrid Lindgren', shelf: 'read', read: '2021/10/22', count: '1', rating: '5', review: 'Autre' })));
    expect([added, updated, current.length]).toEqual([0, 1, 1]);
    expect(mine).toMatchObject({ id: 'mien', titre: 'Pippi longstocking', note: 2, avis: 'Mon avis', dateFin: '2021-10-25', pages: 160, saga: 'Pippi', tome: 1 });
    expect(mine.lectures ?? []).toEqual([]); /* 3 jours d'écart : la même lecture, pas une relecture */
  });

  it('marque comme lu un livre encore à lire, mais ne touche pas à une lecture en cours', () => {
    const csv = goodreads(gr({ id: '1', title: 'A', isbn: '', shelf: 'read', read: '2025/01/02', count: '1', rating: '4' }), gr({ id: '2', title: 'B', isbn: '', shelf: 'read', read: '2025/01/02', count: '1' }));
    const { current } = complete([book('a', { titre: 'A', auteur: 'Auteur', statut: 'tbr' }), book('b', { titre: 'B', auteur: 'Auteur', pageActuelle: 40 })], csv.replace(/"=""0142402494"""/g, ''));
    expect(current).toHaveLength(2);
    expect(current[0]).toMatchObject({ statut: 'done', dateFin: '2025-01-02', note: 4 });
    expect(current[1]).toMatchObject({ statut: 'reading', pageActuelle: 40 });
    expect(current[1].lectures ?? []).toEqual([]);
  });

  it('ajoute les relectures manquantes, et rien de plus au 2e import', () => {
    const row = 'Relu,Auteur,"",,paperback,read,2020/01/01,2024/03/01,"2024/02/01-2024/03/01, 2021/05/05",3,"",,,,,,,4.0,,"",,"",No';
    const current = [book('x', { titre: 'Relu', auteur: 'Auteur', statut: 'done', dateFin: '2021-05-06', note: 3 })];
    complete(current, storygraph(row));
    expect(current[0]).toMatchObject({ dateFin: '2024-03-01' });
    expect(past(current[0])).toEqual(['', '2021-05-06']);
    const before = structuredClone(current);
    expect(complete(current, storygraph(row))).toMatchObject({ added: 0, updated: 0 });
    expect(current).toEqual(before);
  });
});

it('importe depuis les réglages, puis cherche pages et couvertures', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    if (!url.includes('openlibrary.org/api/books')) throw new Error('hors ligne');
    asked.push(url);
    return { ok: true, json: async () => ({ 'ISBN:9780575079793': { number_of_pages: 515, cover: { medium: 'https://covers.openlibrary.org/b/id/1-M.jpg' } } }) };
  });
  const csv = storygraph('The Blade Itself,Joe Abercrombie,"",9780575079793,paperback,to-read,2021/01/01,"","",0,"",,,,,,,,,"",,"",No');
  const dialog = () => document.getElementById('dlgBtns')!.textContent!;
  window.importData({ files: [new File([csv], 'export.csv')], value: '' });
  await vi.waitUntil(() => dialog().includes('wishlist'));
  window.dlgAct(1);
  await settle(); await synced();
  expect(asked).toHaveLength(1);
  expect(cloud.library.books).toMatchObject([{ titre: 'The Blade Itself', possession: 'envie', statut: 'tbr', pages: 515, couverture: 'https://covers.openlibrary.org/b/id/1-M.jpg' }]);
});
