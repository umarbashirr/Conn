/* "Open HTML file" serves the file's folder to the page, and the page can run
   anything, so what a folder keeps out of sight stays out of reach: names that
   start with a dot, and everything when the folder is the home folder or one
   above it. */
// Run for a change to 'src/main/html-server.js' (check.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'html-server-')));
const home = path.join(top, 'home');
process.env.HOME = process.env.USERPROFILE = home;
const { urlFor } = createRequire(import.meta.url)('../src/main/html-server.js');

const put = (file, text = 'words') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const get = async (url, rel = '') => { const r = await fetch(new URL(rel, url)); return r.status === 200 ? r.text() : r.status; };
const pass = (what) => console.log(`PASS ${what}`);

try {
  const site = path.join(home, 'site');
  const url = await urlFor(put(path.join(site, 'my page.html'), 'page'));
  put(path.join(site, 'css', 'a.css'), 'css');
  assert.equal(await get(url), 'page');
  assert.equal(await get(url, 'css/a.css'), 'css');
  pass('a page opens with the files beside and below it');

  put(path.join(site, '.env'), 'KEY=1');
  put(path.join(site, '.git', 'config'));
  put(path.join(site, 'css', '.cache', 'a.txt'));
  fs.symlinkSync(path.join(site, '.env'), path.join(site, 'env.txt'));
  fs.symlinkSync(path.join(site, '.git'), path.join(site, 'repo'));
  for (const rel of ['.env', '%2Eenv', '.git/config', 'css/.cache/a.txt', 'env.txt', 'repo/config', 'css/..%2F.env']) assert.equal(await get(url, rel), 404, rel);
  pass('names that start with a dot are not served, nor a link to one');

  put(path.join(home, 'notes.txt'));
  put(path.join(top, 'other', 'notes.txt'));
  const one = await urlFor(put(path.join(home, 'one.html'), 'one'));
  const two = await urlFor(put(path.join(home, 'two.html'), 'two'));
  assert.equal(await get(one), 'one');
  assert.equal(await get(two), 'two');
  for (const rel of ['notes.txt', 'site/my page.html', 'two.html']) assert.equal(await get(one, rel), 404, rel);
  const above = await urlFor(put(path.join(top, 'above.html'), 'above'));
  assert.equal(await get(above), 'above');
  for (const rel of ['other/notes.txt', 'home/notes.txt']) assert.equal(await get(above, rel), 404, rel);
  pass('a page in the home folder or above it opens alone');

  assert.equal(await get(await urlFor(put(path.join(home, '.reports', 'r.html'), 'r'))), 'r');
  assert.equal(await get(await urlFor(put(path.join(site, '.draft.html'), 'draft'))), 'draft');
  pass('a file the person picked opens whatever it or its folder is called');
} catch (e) {
  console.log(`FAIL ${e.message}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(top, { recursive: true, force: true });
}
