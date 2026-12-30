import { beforeEach, describe, expect, it } from 'vitest';
import { book, cloud, local, openApp, readTo, synced } from './app';

const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const text = (id: string) => document.getElementById(id)!.textContent!;
const isOpen = (id: string) => document.getElementById(id)!.classList.contains('open');
type Loan = { id: string; titre: string; personne: string; type: string; rendu: boolean; retour?: string; bookId?: string };
const loans = async () => (await local()).loans as Loan[];

describe('prêts et emprunts', () => {
  beforeEach(async () => {
    /* prêts importés de Book Nova : un titre, pas de lien vers le livre */
    cloud.seed([book('dune', { titre: 'Dune' }), book('emma', { titre: 'Emma' })], { loans: [
      { id: 'l1', titre: 'DUNE', personne: 'Léa', type: 'prete', date: '2025-12-01', note: '', rendu: false },
      { id: 'l2', titre: 'Candide', personne: 'Médiathèque', type: 'emprunte', date: '2026-03-08', note: 'avant avril', rendu: false },
      { id: 'l3', titre: 'Emma', personne: 'Tom', type: 'prete', date: '2024-01-01', note: '', rendu: true },
    ] });
    await openApp();
    window.switchTab('loans');
  });
  const fill = (titre: string, personne: string) => { field('ln_titre').value = titre; window.loanSearch(); field('ln_personne').value = personne; };

  it('montre les prêts déjà importés, avec leur durée', () => {
    const page = text('loanWrap');
    expect(page).toContain('Livres prêtés (1)');
    expect(page).toContain('Prêté à Léa');
    expect(page).toContain('il y a 3 mois');
    expect(page).toContain('Livres empruntés (1)');
    expect(page).toContain('il y a 2 jours');
    expect(page).toContain('Rendus (1)');
  });

  it('signale le livre prêté dans la bibliothèque et sur sa fiche, jusqu\'au retour', async () => {
    window.switchTab('lib');
    expect(text('bookList').match(/Prêté à/g)).toHaveLength(1); /* pas Emma, déjà rendu */
    window.openInfo('dune');
    expect(text('infoBody')).toContain('Prêté à Léa');
    window.returnLoan('l1');
    expect((await loans()).find(l => l.id === 'l1')).toMatchObject({ rendu: true, retour: '2026-03-10' });
    expect(text('bookList')).not.toContain('Prêté à');
  });

  it('prête un livre depuis sa fiche, puis le modifie et le supprime', async () => {
    window.openInfo('emma');
    window.openLoan(null, 'emma');
    expect(field('ln_titre').value).toBe('Emma');
    field('ln_personne').value = 'Zoé';
    window.saveLoan();
    expect(isOpen('loanModal')).toBe(false);
    expect(text('infoBody')).toContain('Prêté à Zoé');
    const added = (await loans()).find(l => l.personne === 'Zoé')!;
    expect(added).toMatchObject({ bookId: 'emma', type: 'prete', rendu: false });
    window.openLoan(added.id);
    field('ln_personne').value = 'Zoé M.';
    window.saveLoan();
    expect((await loans()).filter(l => l.titre === 'Emma').map(l => l.personne).sort()).toEqual(['Tom', 'Zoé M.']);
    window.openLoan(added.id);
    window.deleteLoan();
    window.dlgAct(0);
    expect((await loans()).map(l => l.id).sort()).toEqual(['l1', 'l2', 'l3']);
  });

  it('accepte un livre absent de la bibliothèque, propose ceux qui y sont, refuse un prêt incomplet', async () => {
    window.openLoan(null);
    fill('em', '');
    expect(text('ln_sug')).toContain('Emma');
    window.saveLoan();
    expect(isOpen('loanModal')).toBe(true);
    fill('Un inconnu', 'Max');
    window.saveLoan();
    expect((await loans()).find(l => l.personne === 'Max')).toMatchObject({ titre: 'Un inconnu', bookId: '' });
  });
});

describe('citations', () => {
  const quotes = async (id: string) => (await local()).books.find(b => b.id === id)!.citations as string[];
  const search = (q: string) => {
    field('quoteSearch').value = q;
    window.renderQuotes();
    return [...document.querySelectorAll('#quoteList .mile')].map(e => e.textContent!.trim());
  };
  beforeEach(async () => {
    cloud.seed([
      book('petit', { titre: 'Le Petit Prince', auteur: 'Saint-Exupéry', citations: ['L\'essentiel est invisible pour les yeux.', 'On ne voit qu\'avec le cœur.'] }),
      book('emma', { titre: 'Emma', auteur: 'Jane Austen', citations: ['Elle disait "oui" & <non>.'] }),
      book('vide'),
    ]);
    await openApp();
    window.switchTab('quotes');
  });

  it('réunit et retrouve les citations, sans se soucier des accents', () => {
    expect(search('')).toHaveLength(3);
    expect(search('Coeur')).toEqual(['“On ne voit qu\'avec le cœur.”']);
    expect(search('L’ESSENTIEL')).toEqual(['“L\'essentiel est invisible pour les yeux.”']);
    expect(search('exupery')).toHaveLength(2);
    expect(search('austen')).toEqual(['“Elle disait "oui" & <non>.”']);
    expect(search('introuvable')).toHaveLength(0);
    expect(text('quoteList')).toContain('Aucune citation ne correspond');
  });

  it('ajoute une citation en choisissant le livre', async () => {
    window.openQuote(null);
    field('ct_text').value = 'Première ligne\nDeuxième ligne';
    window.saveQuote();
    expect(isOpen('quoteModal')).toBe(true); /* il manque le livre */
    window.pickQuoteBook('vide');
    expect(field('ct_text').value).toBe('Première ligne\nDeuxième ligne');
    window.saveQuote();
    expect(await quotes('vide')).toEqual(['Première ligne\nDeuxième ligne']);
    expect(isOpen('quoteModal')).toBe(false);
  });

  it('modifie puis supprime la bonne citation, en touchant sa ligne', async () => {
    const row = [...document.querySelectorAll<HTMLElement>('#quoteList .mile')].find(e => e.textContent!.includes('oui'))!;
    window.openQuote(row.dataset.b, row.dataset.q);
    field('ct_text').value = 'Corrigée';
    window.saveQuote();
    expect(await quotes('emma')).toEqual(['Corrigée']);
    window.openQuote('petit', 'On ne voit qu\'avec le cœur.');
    window.deleteQuote();
    window.dlgAct(0);
    expect(await quotes('petit')).toEqual(['L\'essentiel est invisible pour les yeux.']);
  });

  it('garde les citations ajoutées au même livre sur deux appareils', async () => {
    cloud.edit(d => { (d.books.find(b => b.id === 'emma')!.citations as string[]).push('De la tablette'); });
    window.openQuote('emma');
    field('ct_text').value = 'Du téléphone';
    window.saveQuote();
    readTo('vide', 5);
    await synced();
    expect((cloud.book('emma')!.citations as string[]).slice().sort()).toEqual(['De la tablette', 'Du téléphone', 'Elle disait "oui" & <non>.']);
  });
});
