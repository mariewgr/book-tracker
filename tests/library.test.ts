import { beforeEach, describe, expect, it } from 'vitest';
import { book, cloud, editBook, local, openApp, synced } from './app';

const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const text = (id: string) => document.getElementById(id)!.textContent!;
const saved = async (id: string) => (await local()).books.find(b => b.id === id)!;
type Reading = { id: string; fin: string; note: number };
const history = async (id: string) => ((await saved(id)).lectures as Reading[]).map(r => [r.fin, r.note]).sort();

describe('tri de la bibliothèque', () => {
  const titles = (sort: string) => {
    window.setLibSort(sort);
    return [...document.querySelectorAll('#bookList h3')].map(h => h.textContent);
  };
  beforeEach(async () => {
    cloud.seed([
      book('1', { titre: 'Zadig', auteur: 'Voltaire', pages: 90, note: 3, statut: 'done', dateFin: '2026-01-05', dateAjout: 3 }),
      book('2', { titre: 'Éragon', auteur: 'Christopher Paolini', pages: 700, note: 5, statut: 'done', dateFin: '2026-02-01', dateAjout: 1 }),
      book('3', { titre: 'La Reine 2', auteur: 'Maas, Sarah J.', saga: 'Reine', tome: 10, pages: 0, dateAjout: 4 }),
      book('4', { titre: 'La Reine 1', auteur: 'Maas, Sarah J.', saga: 'Reine', tome: 2, pages: 400, dateAjout: 2 }),
      book('5', { titre: 'Anonyme', auteur: '', pages: 200, dateAjout: 5 }),
    ]);
    await openApp();
    window.switchTab('lib');
  });

  it('range selon chaque critère, les livres sans l\'information en dernier', () => {
    expect(titles('recent')).toEqual(['Anonyme', 'La Reine 2', 'Zadig', 'La Reine 1', 'Éragon']);
    expect(titles('ancien')).toEqual(['Éragon', 'La Reine 1', 'Zadig', 'La Reine 2', 'Anonyme']);
    expect(titles('titre')).toEqual(['Anonyme', 'Éragon', 'La Reine 1', 'La Reine 2', 'Zadig']);
    expect(titles('auteur')).toEqual(['La Reine 1', 'La Reine 2', 'Éragon', 'Zadig', 'Anonyme']);
    expect(titles('note').slice(0, 2)).toEqual(['Éragon', 'Zadig']);
    expect(titles('longs')).toEqual(['Éragon', 'La Reine 1', 'Anonyme', 'Zadig', 'La Reine 2']);
    expect(titles('courts')).toEqual(['Zadig', 'Anonyme', 'La Reine 1', 'Éragon', 'La Reine 2']);
    expect(titles('fin').slice(0, 2)).toEqual(['Éragon', 'Zadig']);
  });

  it('retient le tri choisi, aussi sur les autres appareils', async () => {
    titles('titre');
    await synced();
    await openApp();
    window.switchTab('lib');
    expect(field('libSort').value).toBe('titre');
    expect(document.querySelector('#bookList h3')!.textContent).toBe('Anonyme');
  });
});

describe('livre déjà présent', () => {
  const type = (values: Record<string, string>) => {
    window.switchTab('lib');
    window.openAdd();
    for (const [k, v] of Object.entries(values)) field(k).value = v;
    window.updateDupMsg();
    return text('dupMsg');
  };
  beforeEach(async () => {
    cloud.seed([
      book('dune', { titre: 'Dune', auteur: 'Frank Herbert', isbn: '9782266320481', statut: 'done' }),
      book('acotar', { titre: 'La Cour', auteur: 'Sarah J. Maas', tome: 1 }),
    ]);
    await openApp();
  });

  it('reconnaît le même livre malgré l\'écriture, et pas un autre', () => {
    expect(type({ f_titre: ' dune ' })).toContain('« Dune » de Frank Herbert (Terminé)');
    expect(type({ f_titre: 'La cour', f_auteur: 'Maas, Sarah J.' })).toContain('La Cour');
    expect(type({ f_isbn: '978-2-266-32048-1' })).toContain('Dune');
    expect(type({ f_isbn: '2266320483' })).toContain('Dune');
    expect(type({ f_titre: 'Dune', f_auteur: 'Quelqu\'un Autre' })).toBe('');
    expect(type({ f_titre: 'La cour', f_tome: '2' })).toBe('');
    expect(type({ f_titre: 'Dune messiah' })).toBe('');
  });

  it('demande avant d\'ajouter, et ajoute si on confirme', async () => {
    type({ f_titre: 'Dune' });
    window.saveBook();
    expect(document.getElementById('dlg')!.classList.contains('open')).toBe(true);
    expect((await local()).books).toHaveLength(2);
    window.dlgAct(1); /* « Ajouter quand même » */
    expect((await local()).books).toHaveLength(3);
  });

  it('ne prévient pas quand on modifie un livre existant', async () => {
    editBook('dune', { f_genre: 'SF' });
    expect((await saved('dune')).genre).toBe('SF');
  });
});

describe('relectures', () => {
  const reread = (id: string, date: string, stars: number, readingId?: string) => {
    window.openReading(id, readingId);
    field('rd_noDate').checked = date === '';
    field('rd_date').value = date;
    if (stars) window.setReadingStar(stars);
    window.saveReading();
  };
  beforeEach(async () => {
    cloud.seed([
      book('a', { statut: 'done', progression: 100, pageActuelle: 300, note: 3, avis: 'Bien', dateFin: '2026-01-10' }),
      book('vieux', { statut: 'done', note: 4, dateFin: '2019-05-05', relectures: 2 }),
    ]);
    await openApp();
  });

  it('la relecture devient la lecture actuelle, la précédente est gardée', async () => {
    reread('a', '2026-03-01', 5);
    expect(await saved('a')).toMatchObject({ dateFin: '2026-03-01', note: 5, avis: 'Bien', statut: 'done' });
    expect(await history('a')).toEqual([['2026-01-10', 3]]);
  });

  it('une lecture plus ancienne rejoint l\'historique sans changer la date du livre', async () => {
    reread('a', '2018-07-01', 2);
    reread('a', '', 0);
    expect(await saved('a')).toMatchObject({ dateFin: '2026-01-10', note: 3 });
    expect(await history('a')).toEqual([['', 0], ['2018-07-01', 2]]);
  });

  it('chaque lecture compte dans l\'objectif, le calendrier et les stats', async () => {
    reread('a', '2026-03-01', 5);
    window.switchTab('home');
    expect(document.querySelectorAll('#homeWrap .stat .n')[1].textContent).toBe('2');
    window.switchTab('cal');
    window.calMove(-2);
    window.selectCalDay('2026-01-10');
    expect(text('dayDetail')).toContain('Livre a');
    expect(text('dayDetail')).toContain('★★★');
    window.switchTab('stats');
    expect(document.querySelector('#statCards .n')!.textContent).toBe('2'); /* deux livres différents… */
    expect(text('statCards')).toContain('3Relectures'); /* …lus cinq fois en tout */
  });

  it('reprendre puis finir un livre crée une relecture', async () => {
    window.quickSetStatut('a', 'reading');
    window.dlgAct(0);
    expect(await history('a')).toEqual([['2026-01-10', 3]]);
    window.openQuick('a');
    window.saveQuick(true);
    expect((await saved('a')).dateFin).toBe('2026-03-10');
    expect(await history('a')).toEqual([['2026-01-10', 3]]);
  });

  it('pareil en passant par le formulaire', async () => {
    editBook('a', { f_page: '5' }, 'reading');
    expect(await history('a')).toEqual([['2026-01-10', 3]]);
    editBook('a', { f_genre: 'SF' });
    expect(await history('a')).toEqual([['2026-01-10', 3]]);
  });

  it('l\'ancien compteur devient des lectures sans date, qu\'on peut compléter ou supprimer', async () => {
    window.openInfo('vieux');
    expect(text('infoBody')).toContain('3 fois');
    reread('vieux', '2021-06-06', 5, 'relecture0');
    /* plus récente que 2019 : elle passe en lecture actuelle */
    expect(await saved('vieux')).toMatchObject({ dateFin: '2021-06-06', note: 5 });
    expect(await history('vieux')).toEqual([['', 0], ['2019-05-05', 4]]);
    window.openReading('vieux', 'relecture1');
    window.deleteReading();
    window.dlgAct(0);
    expect(await history('vieux')).toEqual([['2019-05-05', 4]]);
  });

  it('refuse une date dans le futur', async () => {
    reread('a', '2026-12-25', 5);
    expect((await saved('a')).dateFin).toBe('2026-01-10');
  });
});
