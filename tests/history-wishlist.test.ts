import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ME, book, cloud, editBook, local, openApp, readTo, settle, synced } from './app';

const text = (id: string) => document.getElementById(id)!.textContent!;
const at = (iso: string) => +new Date(iso);
const removeBook = (id: string) => { window.openInfo(id); document.getElementById('infoEditBtn')!.click(); window.deleteBook(); window.dlgAct(0); };
const ids = async () => (await local()).books.map(b => b.id).sort();
/* Liste affichée dans Réglages, la plus récente en premier */
const list = async () => {
  window.openHistory();
  await settle();
  return [...document.querySelectorAll<HTMLElement>('#historyList .mile')];
};
/* Touche une version puis le bouton de la fenêtre qui contient `label` */
const choose = async (row: HTMLElement, label: string) => {
  window.pickVersion(row.dataset.v);
  const i = [...document.querySelectorAll('#dlgBtns button')].findIndex(b => b.textContent!.includes(label));
  expect(i).toBeGreaterThanOrEqual(0);
  window.dlgAct(i);
  await synced();
};

describe('revenir à une version précédente', () => {
  beforeEach(async () => {
    cloud.seed([book('a', { titre: 'Alpha' }), book('b', { titre: 'Bravo' }), book('c')], { meta: { updatedAt: at('2026-03-09T21:40') } });
    await openApp({ at: '2026-03-10T09:00' });
  });

  it('garde la fin de chaque jour, pas la journée en cours', async () => {
    readTo('a', 40);
    await synced();
    await openApp({ fresh: false, at: '2026-03-10T18:00' });
    expect((await list()).map(r => r.textContent!.match(/\d+ mars à [\d:]+/)![0])).toEqual(['9 mars à 21:40']);
    readTo('a', 50);
    await synced();
    await openApp({ fresh: false, at: '2026-03-12T09:00' });
    expect((await list()).map(r => r.textContent!.match(/\d+ mars à [\d:]+/)![0])).toEqual(['10 mars à 18:00', '9 mars à 21:40']);
  });

  it('garde la veille quand l\'app reste ouverte, et dix jours au plus', async () => {
    for (let day = 10; day <= 24; day++) {
      vi.setSystemTime(new Date(`2026-03-${day}T10:00`));
      document.dispatchEvent(new Event('visibilitychange'));
      readTo('a', day);
      await synced();
    }
    const days = (await list()).map(r => +r.textContent!.match(/(\d+) mars/)![1]);
    expect(days).toEqual([23, 22, 21, 20, 19, 18, 17, 16, 15, 14]);
  });

  it('récupère seulement les livres supprimés, sans toucher au reste', async () => {
    removeBook('b');
    readTo('a', 120);
    await synced();
    expect(cloud.library.books.map(b => b.id).sort()).toEqual(['a', 'c']);
    const [row] = await list();
    expect(row.textContent).toContain('3 livres · depuis : 1 supprimé, 1 modifié');
    await choose(row, 'Récupérer');
    expect(await ids()).toEqual(['a', 'b', 'c']);
    expect(cloud.book('a')!.pageActuelle).toBe(120);
    expect(cloud.book('b')!.titre).toBe('Bravo');
  });

  it('revient en arrière sur tous les appareils, en gardant les images actuelles', async () => {
    const image = `https://x/storage/v1/object/public/bibli/${ME}/nouvelle.jpg`;
    removeBook('b');
    editBook('a', { f_titre: 'Alpha modifié', f_couverture: image });
    window.setPossession('c', 'envie');
    await synced();
    await choose((await list())[0], 'Revenir');
    expect(cloud.library.books.map(b => b.id).sort()).toEqual(['a', 'b', 'c']);
    expect(cloud.book('a')).toMatchObject({ titre: 'Alpha', couverture: image });
    expect(cloud.book('c')!.possession ?? '').toBe('');
    /* un autre appareil reçoit la version restaurée */
    await openApp({ at: '2026-03-10T10:00' });
    expect(await ids()).toEqual(['a', 'b', 'c']);
  });

  it('le retour en arrière est annulable et ne change ni les réglages ni le profil', async () => {
    const { db } = await import('../src/core/state');
    db.settings.taille = 180; db.profile.publicPal = false; db.profile.nom = 'Marie';
    removeBook('b');
    await synced();
    await choose((await list())[0], 'Revenir');
    const lib = await local();
    expect(lib.settings).toMatchObject({ taille: 180 });
    expect(lib.profile).toMatchObject({ nom: 'Marie' });
    const undo = (await list()).find(r => r.textContent!.includes('Juste avant un retour en arrière'))!;
    await choose(undo, 'Revenir');
    expect(await ids()).toEqual(['a', 'c']);
  });

  it('ne perd pas un livre ajouté sur un autre appareil pendant le retour en arrière', async () => {
    removeBook('b');
    await synced();
    const [row] = await list();
    cloud.edit(d => { d.books.push(book('ailleurs')); });
    await choose(row, 'Revenir');
    expect(cloud.library.books.map(b => b.id).sort()).toEqual(['a', 'ailleurs', 'b', 'c']);
  });

  it('garde une copie avant un import qui remplace tout', async () => {
    const file = new File([JSON.stringify({ books: [book('importé')] })], 'sauvegarde.json');
    window.importData({ files: [file], value: '' });
    await vi.waitUntil(() => text('dlgBtns').includes('Tout remplacer')); /* lecture du fichier */
    window.dlgAct(1); /* Tout remplacer */
    await synced();
    expect(await ids()).toEqual(['importé']);
    const copy = (await list()).find(r => r.textContent!.includes('Juste avant un import'))!;
    await choose(copy, 'Revenir');
    expect(await ids()).toEqual(['a', 'b', 'c']);
  });

  it('propose aussi la version précédente du cloud, si elle existe et diffère', async () => {
    cloud.tables.bibli[0].previous_data = { books: [book('a'), book('perdu')], meta: { updatedAt: at('2026-03-01T08:00') } };
    const rows = await list();
    expect(rows).toHaveLength(2);
    expect(rows[1].textContent).toContain('Juste avant le dernier enregistrement');
    cloud.down = true; /* hors ligne : celles de l'appareil restent accessibles */
    expect(await list()).toHaveLength(1);
  });
});

describe('wishlist', () => {
  const shown = (filter: string) => {
    window.setLibFilter(filter);
    return [...document.querySelectorAll('#bookList h3')].map(h => h.textContent).sort();
  };
  beforeEach(async () => {
    cloud.seed([
      book('pal', { titre: 'En pile', statut: 'tbr' }), book('envie', { titre: 'Envie', statut: 'tbr', possession: 'envie' }),
      book('lu', { titre: 'Lu à la bibliothèque', statut: 'done', dateFin: '2026-01-01', possession: 'non' }),
      book('futur', { titre: 'Précommande', statut: 'tbr', possession: 'envie', dateParution: '2026-09-01' }),
    ]);
    await openApp();
    window.switchTab('lib');
  });

  it('sépare wishlist, PAL et livres possédés', () => {
    expect(shown('tbr')).toEqual(['En pile']);
    expect(shown('wish')).toEqual(['Envie', 'Précommande']);
    expect(shown('owned')).toEqual(['En pile']);
    expect(shown('all')).toHaveLength(4);
    window.switchTab('home');
    expect(text('homeWrap')).toContain('Ma PAL (1)');
    window.switchTab('shelf');
    expect(text('shelfList')).toContain('Ma PAL (1)');
  });

  it('« Je l\'ai maintenant » fait entrer le livre dans la PAL', async () => {
    shown('wish');
    expect(document.querySelectorAll('#bookList .quickbtn')).toHaveLength(1); /* pas pour un livre pas encore sorti */
    window.setPossession('envie', '');
    await synced();
    expect(cloud.book('envie')!.possession).toBe('');
    expect(shown('tbr')).toEqual(['En pile', 'Envie']);
  });

  it('se règle dans le formulaire, qui part de la wishlist quand on y est, et garde le choix', async () => {
    shown('wish');
    window.openAdd();
    (document.getElementById('f_titre') as HTMLInputElement).value = 'Nouveau';
    window.saveBook();
    expect((await local()).books.find(b => b.titre === 'Nouveau')).toMatchObject({ possession: 'envie', statut: 'tbr' });
    editBook('lu', { f_titre: 'Lu ailleurs' });
    expect((await local()).books.find(b => b.id === 'lu')).toMatchObject({ titre: 'Lu ailleurs', possession: 'non' });
    window.openAdd();
    (document.getElementById('f_titre') as HTMLInputElement).value = 'Envie';
    window.updateDupMsg();
    expect(text('dupMsg')).toContain('(Wishlist)');
  });

  it('laisse la wishlist hors de la grande bibliothèque', async () => {
    const { libEffItems } = await import('../src/pages/library');
    expect(libEffItems().map((i: { bookId: string }) => i.bookId).sort()).toEqual(['lu', 'pal']);
  });
});
