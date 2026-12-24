/* Every model Conn downloads is asked for by commit, so what somebody pushes to
   the model's repo later is never what gets loaded. The real workers run here
   with a fetch that writes down each address. It gives them settings to read, so
   they go on to ask for the rest, and answers 404 for the model itself. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-model-pin-'));
const log = path.join(dir, 'asked.log');
const stub = path.join(dir, 'fetch.mjs');
fs.writeFileSync(stub, `import fs from 'node:fs';
globalThis.fetch = async (url) => {
  url = String(url?.url || url);
  fs.appendFileSync(${JSON.stringify(log)}, url + '\\n');
  return url.endsWith('.json') ? new Response(JSON.stringify({ model_type: /whisper/.test(url) ? 'whisper' : 'bert' })) : new Response('', { status: 404 });
};`);
process.env.NODE_OPTIONS = `--import=${pathToFileURL(stub)}`;
const load = Module._load;
Module._load = (name, ...rest) => (name === 'electron' ? { app: { getPath: () => dir } } : load(name, ...rest));

const speech = require(path.join(ROOT, 'src/main/builtin-speech.js'));
const { createEmbedder, MODELS } = require(path.join(ROOT, 'src/main/recall/embedder.js'));
const embedder = createEmbedder({ cacheDir: path.join(dir, 'embeddings') });

async function asked(warm) {
  fs.rmSync(log, { force: true });
  await assert.rejects(warm());
  return fs.readFileSync(log, 'utf8').trim().split('\n');
}
try {
  const models = [
    ...Object.entries(speech.MODELS).map(([id, m]) => [m, () => speech.warm(id)]),
    ...Object.entries(MODELS).filter(([, m]) => m.repo).map(([id, m]) => [m, () => embedder.warm(id)]),
  ];
  for (const [m, warm] of models) {
    const urls = await asked(warm);
    for (const file of ['/config.json', '/tokenizer.json', '.onnx']) assert.ok(urls.some((u) => u.endsWith(file)), `${file} of ${m.repo} was not asked for`);
    for (const url of urls) assert.match(url, new RegExp(`/${m.repo}/resolve/[0-9a-f]{40}/`), `${m.repo} is not asked for by commit`);
    console.log(`PASS ${m.repo} is asked for by commit`);
  }
} finally {
  speech.stop(); embedder.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
