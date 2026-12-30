import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/* Inscrit dans sw.js la liste des fichiers à garder hors ligne (ceux que l'app utilise vraiment) et
   une version calculée sur leur contenu : plus de numéro de cache à changer à la main. */
function offlineFiles(): Plugin {
  let out = '';
  return {
    name: 'offline-files',
    apply: 'build',
    configResolved(config) { out = resolve(config.root, config.build.outDir); },
    closeBundle() {
      const read = (f: string) => readFileSync(resolve(out, f));
      const code = readdirSync(resolve(out, 'assets')).map(f => 'assets/' + f);
      const text = [...code, 'index.html', 'manifest.webmanifest'].map(f => read(f).toString()).join('\n');
      const files = [...code, ...readdirSync(out).filter(f => /\.(png|webmanifest)$/.test(f) && text.includes(f))].sort();
      const sw = read('sw.js').toString();
      const hash = createHash('sha256').update(sw);
      for (const f of ['index.html', ...files]) hash.update(f).update(read(f));
      const build = JSON.stringify({ version: hash.digest('hex').slice(0, 12), files: files.map(f => './' + f) });
      const slot = "const BUILD={version:'dev',files:[]};";
      if (!sw.includes(slot)) throw new Error('sw.js : emplacement BUILD introuvable');
      writeFileSync(resolve(out, 'sw.js'), sw.replace(slot, `const BUILD=${build};`));
    },
  };
}

// base: './' — chemins relatifs dans le build, pour que l'app fonctionne aussi bien servie
// à la racine (dev local) que depuis un sous-dossier (GitHub Pages : /book-tracker/).
export default defineConfig({
  base: './',
  plugins: [offlineFiles()],
  test: { environment: 'happy-dom', setupFiles: './tests/setup.ts' },
});
