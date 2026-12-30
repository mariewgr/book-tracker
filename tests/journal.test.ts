import { beforeEach, describe, expect, it } from 'vitest';
import { book, cloud, editBook, local, openApp, readTo, synced } from './app';

const session = (bookId: string, date: string, pages: number) => ({ id: bookId + date, bookId, date, titre: bookId, pages });
const journal = async (id: string) => (await local()).sessions.filter(s => s.bookId === id)
  .map(s => [s.date, s.pages]).sort();
const saved = async (id: string) => (await local()).books.find(b => b.id === id)!;

describe('journal des pages lues', () => {
  beforeEach(async () => {
    cloud.seed([
      book('a', { pageActuelle: 100, progression: 33 }),
      book('fini', { statut: 'done', progression: 100, pageActuelle: 300, note: 5, avis: 'Superbe', dateFin: '2025-02-02' }),
      book('sansPages', { statut: 'done', progression: 100, pages: 0, dateFin: '2025-01-01' }),
      book('ebook', { format: 'numerique', progression: 50 }),
      book('pal', { statut: 'tbr' }),
    ], { sessions: [session('a', '2026-03-01', 100), session('fini', '2025-02-01', 300)] });
    await openApp();
  });

  it('ajoute les pages lues au jour indiqué', async () => {
    readTo('a', 130);
    expect(await journal('a')).toEqual([['2026-03-01', 100], ['2026-03-10', 30]]);
  });

  it('corriger une page trop haute retire les pages en trop, des plus récentes aux plus anciennes', async () => {
    readTo('a', 250);
    readTo('a', 125);
    expect(await journal('a')).toEqual([['2026-03-01', 100], ['2026-03-10', 25]]);
    readTo('a', 80);
    expect(await journal('a')).toEqual([['2026-03-01', 80]]);
  });

  it('renseigner ou corriger le nombre de pages n\'est pas de la lecture', async () => {
    editBook('sansPages', { f_pages: '420' });
    editBook('ebook', { f_pages: '400' });
    expect(await journal('sansPages')).toEqual([]);
    expect(await journal('ebook')).toEqual([]);
  });

  it('finir un livre compte les dernières pages le jour de la fin', async () => {
    editBook('a', { f_dateFin: '2026-03-08' }, 'done');
    expect(await journal('a')).toEqual([['2026-03-01', 100], ['2026-03-08', 200]]);
  });

  it('un livre lu il y a longtemps, noté après coup, n\'entre pas au journal', async () => {
    editBook('pal', { f_dateFin: '2019-05-05' }, 'done');
    expect(await journal('pal')).toEqual([]);
  });

  it('recommencer un livre garde sa note, son avis et ses pages lues', async () => {
    window.quickSetStatut('fini', 'reading');
    window.dlgAct(0); /* « Reprendre ce livre » */
    editBook('fini', { f_page: '10' });
    expect(await saved('fini')).toMatchObject({ statut: 'reading', note: 5, avis: 'Superbe', dateFin: '', pageActuelle: 10 });
    expect(await journal('fini')).toEqual([['2025-02-01', 300], ['2026-03-10', 10]]);
  });

  it('après minuit, la lecture compte pour le nouveau jour', async () => {
    await openApp({ at: '2026-07-11T01:30:00' }); /* encore le 10 juillet en temps universel */
    readTo('a', 120);
    expect(await journal('a')).toContainEqual(['2026-07-11', 20]);
  });

  it('une note changée après coup arrive dans le fil des ami·e·s', async () => {
    editBook('fini', { f_genre: 'Fantasy' });
    await synced();
    window.openInfo('fini');
    document.getElementById('infoEditBtn')!.click();
    window.setStarVal(3);
    window.saveBook();
    await synced();
    expect(cloud.tables.bibli_feed.map(r => [r.book_id, r.note])).toEqual([['fini', 3]]);
  });
});
