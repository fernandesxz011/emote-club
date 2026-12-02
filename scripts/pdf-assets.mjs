import {readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

/** Copy only the PDF parser, worker, data files and their licenses from the pinned package. */
export async function pdfAssets() {
  let packageRoot;
  try {packageRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));}
  catch {throw new Error('Instale as dependências com npm ci antes de gerar a leitura de PDF.');}
  const files = [
    ['build/pdf.min.mjs', 'pdf.min.mjs'],
    ['build/pdf.worker.min.mjs', 'pdf.worker.min.mjs'],
    ['LICENSE', 'LICENSE'],
  ];
  for (const directory of ['cmaps', 'standard_fonts']) {
    for (const entry of await readdir(path.join(packageRoot, directory), {withFileTypes: true})) {
      if (entry.isFile() && (/\.(?:bcmap|pfb|ttf)$/i.test(entry.name) || /^LICENSE/.test(entry.name))) {
        files.push([`${directory}/${entry.name}`, `${directory}/${entry.name}`]);
      }
    }
  }
  return files.map(([source, destination]) => ({source: path.join(packageRoot, source), destination: `vendor/pdfjs/${destination}`}));
}
