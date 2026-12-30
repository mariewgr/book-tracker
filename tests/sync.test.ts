import { beforeEach, describe, expect, it } from 'vitest';
import { SESSION_KEY, ME, book, cloud, local, openApp, readTo, synced } from './app';

const downloads = () => cloud.log.filter(l => l === 'bibli:select:data,updated_at').length;
const writes = () => cloud.log.filter(l => /^bibli:(insert|update)/.test(l)).length;

describe('synchronisation entre appareils', () => {
  beforeEach(async () => {
    cloud.seed([book('a'), book('b'), book('c')]);
    await openApp();
  });

  it('un appareil neuf récupère le cloud sans rien y écrire', async () => {
    expect((await local()).books).toHaveLength(3);
    expect(writes()).toBe(0);
  });

  it('garde les modifications faites sur deux appareils', async () => {
    cloud.edit(d => { d.books.find(b => b.id === 'b')!.pageActuelle = 77; d.books.push(book('z')); });
    readTo('a', 50);
    await synced();
    expect(cloud.book('a')!.pageActuelle).toBe(50);
    expect(cloud.book('b')!.pageActuelle).toBe(77);
    expect((await local()).books.map(b => b.id).sort()).toEqual(['a', 'b', 'c', 'z']);
  });

  it('au retour du réseau, n\'écrase pas un cloud plus récent', async () => {
    cloud.edit(d => { d.books.find(b => b.id === 'c')!.note = 4; });
    window.dispatchEvent(new Event('online'));
    await synced();
    expect(cloud.book('c')!.note).toBe(4);
    expect(writes()).toBe(0);
  });

  it('respecte une suppression faite ailleurs, sauf si le livre a été modifié ici', async () => {
    cloud.edit(d => { d.books = d.books.filter(b => b.id === 'c'); });
    readTo('a', 60);
    await synced();
    expect(cloud.library.books.map(b => b.id).sort()).toEqual(['a', 'c']);
  });

  it('recommence si le cloud change entre la lecture et l\'écriture', async () => {
    cloud.beforeWrite = () => cloud.edit(d => { d.books.find(b => b.id === 'b')!.pageActuelle = 111; });
    readTo('a', 70);
    await synced();
    expect([cloud.book('a')!.pageActuelle, cloud.book('b')!.pageActuelle]).toEqual([70, 111]);
  });

  it('une modification non envoyée survit au redémarrage de l\'app', async () => {
    cloud.down = true;
    readTo('a', 90);
    await synced();
    cloud.down = false;
    cloud.edit(d => { d.books.find(b => b.id === 'b')!.pageActuelle = 120; });
    await openApp({ fresh: false, at: '2026-03-11T12:00:00' });
    expect([cloud.book('a')!.pageActuelle, cloud.book('b')!.pageActuelle]).toEqual([90, 120]);
  });

  it('réseau en panne : la bibliothèque reste accessible, sauf après une déconnexion', async () => {
    const shown = (id: string) => !document.getElementById(id)!.classList.contains('hidden');
    cloud.down = true;
    localStorage.setItem(SESSION_KEY, JSON.stringify({ user: { id: ME } }));
    for (const session of ['waiting', 'failed'] as const) {
      await openApp({ fresh: false, session });
      expect([shown('appRoot'), shown('authScreen')]).toEqual([true, false]);
      expect(document.getElementById('homeWrap')!.textContent).toContain('Livre a');
    }
    localStorage.removeItem(SESSION_KEY);
    await openApp({ fresh: false, session: 'failed' });
    expect([shown('appRoot'), shown('authScreen')]).toEqual([false, true]);
  });

  it('ne mélange pas l\'avancement de deux appareils sur un même livre', async () => {
    cloud.edit(d => { Object.assign(d.books.find(b => b.id === 'a')!, { statut: 'done', progression: 100, pageActuelle: 300, dateFin: '2026-03-09' }); });
    readTo('a', 95);
    await synced();
    const { statut, pageActuelle, dateFin } = cloud.book('a')!;
    expect([['reading', 95, ''], ['done', 300, '2026-03-09']]).toContainEqual([statut, pageActuelle, dateFin]);
  });

  it('répare un cloud vidé au lieu d\'effacer l\'appareil', async () => {
    cloud.edit(d => { d.books = []; });
    window.dispatchEvent(new Event('online'));
    await synced();
    expect((await local()).books).toHaveLength(3);
    expect(cloud.library.books).toHaveLength(3);
  });

  it('ne retélécharge pas la bibliothèque après son propre envoi', async () => {
    const before = downloads();
    readTo('a', 80);
    await synced();
    window.dispatchEvent(new Event('online'));
    await synced();
    expect(writes()).toBe(1);
    expect(downloads()).toBe(before);
  });
});
