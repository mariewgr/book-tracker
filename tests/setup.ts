/* Les dates « jour » de l'app dépendent du fuseau : on teste toujours à l'heure de Paris. */
process.env.TZ = 'Europe/Paris';

/* Node 25 a son propre localStorage, inutilisable sans fichier, qui masque celui du faux navigateur */
for (const name of ['localStorage', 'sessionStorage']) {
  const items = new Map<string, string>();
  Object.defineProperty(globalThis, name, { configurable: true, value: {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => { items.set(k, String(v)); },
    removeItem: (k: string) => { items.delete(k); },
    clear: () => items.clear(),
  } });
}
