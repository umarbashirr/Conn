/* What the release workflows hand to code from outside: nothing that can write
   to the repo, and no action whose bytes its owner can change afterwards. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [path.join(ROOT, '.github', 'workflows', 'release.yml'), path.join(ROOT, '.github', 'workflows', 'android-release.yml')];
const BUILDS = /\bnpm (ci|install|run)\b|\bnpx\b|gradlew|electron-builder/;
const pass = (name) => console.log(`PASS ${name}`);

assert.deepEqual(FILES.map((f) => path.basename(f)).sort(), fs.readdirSync(path.dirname(FILES[0])).sort(), 'a workflow this does not look at');

for (const full of FILES) {
  const file = path.basename(full);
  const text = fs.readFileSync(full, 'utf8');
  for (const [, uses] of text.matchAll(/uses:\s*(.+)/g)) {
    assert.match(uses, /^[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `${file}: ${uses} is not pinned to a commit`);
  }
  pass(`${file}: every action is pinned to a commit`);

  const { permissions, jobs } = yaml.load(text);
  assert.deepEqual(permissions, { contents: 'read' }, file);
  const writers = Object.entries(jobs).filter(([, j]) => Object.values(j.permissions || {}).includes('write'));
  assert.deepEqual(writers.map(([name]) => name), ['publish'], `${file}: jobs that can write`);
  assert.ok(!jobs.publish.steps.some((s) => BUILDS.test(s.run || '')), `${file}: the job that can write also builds`);
  assert.ok(Object.values(jobs).some((j) => j.steps.some((s) => BUILDS.test(s.run || ''))), `${file}: nothing builds`);
  assert.ok([jobs.publish.needs].flat().length, `${file}: publish waits for the build`);
  pass(`${file}: what builds cannot write, and what writes does not build`);

  for (const [name, job] of Object.entries(jobs)) {
    for (const s of job.steps.filter((x) => x.uses?.startsWith('actions/checkout@'))) {
      assert.equal(s.with?.['persist-credentials'], false, `${file}: ${name} leaves the token in the checkout`);
    }
  }
  pass(`${file}: no token is left in a checkout`);
}
