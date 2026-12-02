import {build} from 'esbuild';
import {copyFile, mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('./', import.meta.url));
const catalogRoot = path.resolve(root, '..');
const output = path.join(root, 'dist');
const staging = path.join(root, '.build');
const seed = JSON.parse(await readFile(path.join(catalogRoot, 'seed.json'), 'utf8'));
if (!Array.isArray(seed) || !seed.length) throw new Error('O catálogo precisa conter emotes.');
const seen = new Set();
const catalog = seed.map(item => {
  if (!/^\d{1,20}$/.test(item.id) || seen.has(item.id)) throw new Error('ID inválido ou duplicado no catálogo.');
  seen.add(item.id);
  const source = new URL(item.source);
  if (source.protocol !== 'https:' || !['roblox.com', 'www.roblox.com'].includes(source.hostname) || source.username || source.password) {
    throw new Error(`Origem inválida para o emote ${item.id}.`);
  }
  return {id: item.id, n: item.name, c: item.category, d: item.description, t: item.tags, i: `./assets/emote-${item.id}.png`, u: source.href};
});

await rm(staging, {recursive: true, force: true});
await mkdir(path.join(staging, 'assets'), {recursive: true});
try {
  await build({
    absWorkingDir: root,
    entryPoints: ['src/main.jsx'],
    outfile: path.join(staging, 'app.js'),
    bundle: true,
    minify: true,
    format: 'esm',
    target: ['es2020'],
    define: {'process.env.NODE_ENV': '"production"'},
    plugins: [{
      name: 'catalog',
      setup(builder) {
        builder.onResolve({filter: /^\.\/data\.json$/}, () => ({path: 'catalog', namespace: 'catalog'}));
        builder.onLoad({filter: /.*/, namespace: 'catalog'}, () => ({contents: JSON.stringify(catalog), loader: 'json'}));
      },
    }],
  });
  await Promise.all(catalog.map(item => copyFile(path.join(catalogRoot, 'assets', `emote-${item.id}.png`), path.join(staging, 'assets', `emote-${item.id}.png`))));
  await copyFile(path.join(root, 'style.css'), path.join(staging, 'style.css'));
  await writeFile(path.join(staging, 'index.html'), `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self';">
<meta name="description" content="Prévia visual do Emote Club: explore emotes Roblox por emoção, consulte os detalhes e copie IDs do catálogo.">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#e8ebf1">
<meta property="og:title" content="Emote Club — prévia do novo visual">
<meta property="og:description" content="Explore a prévia do catálogo de emotes Roblox organizado por emoção.">
<meta property="og:type" content="website">
<title>Emote Club — prévia do novo visual</title>
<link rel="icon" href="./assets/emote-4849499887.png" type="image/png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@700;800;900&amp;family=Figtree:wght@400;500;600;700&amp;display=swap" rel="stylesheet">
<link rel="stylesheet" href="./style.css">
<script src="./app.js" type="module"></script>
</head>
<body><div id="root"></div><noscript>Ative o JavaScript para explorar esta prévia do catálogo.</noscript></body>
</html>
`);
  // Keep the last successful build if bundling or copying assets fails.
  await rm(output, {recursive: true, force: true});
  await rename(staging, output);
  console.log(`Prévia pronta em redesign/dist/: ${catalog.length} emotes, sem Python ou Pillow.`);
} catch (error) {
  await rm(staging, {recursive: true, force: true});
  throw error;
}
