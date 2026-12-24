/* npm run build: bundles src/ into site/world.js, the one script the home page
   loads. The site itself has no build; commit what this writes. */
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = await build({
  entryPoints: [path.join(here, 'src/main.js')],
  outfile: path.join(here, '../../site/world.js'),
  bundle: true, minify: !process.argv.includes('--dev'), format: 'esm', target: 'es2022', metafile: true,
  legalComments: 'inline', logLevel: 'warning',
});
for (const [file, { bytes }] of Object.entries(out.metafile.outputs)) console.log(file, `${(bytes / 1024).toFixed(0)} KB`);
