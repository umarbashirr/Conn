import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { branch, branches } = require('../src/main/git.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-worktree-branches-'));
const main = path.join(root, 'main');
const linked = path.join(root, 'linked');
const git = (...args) => execFileSync('git', args, { cwd: main, stdio: 'pipe', encoding: 'utf8' });

try {
  fs.mkdirSync(main);
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial', '--allow-empty');
  git('branch', 'feature/one');
  git('worktree', 'add', '-q', '-b', 'linked', linked);
  const expected = ['feature/one', 'linked', 'main'];
  assert.equal(branch(linked), 'linked');
  assert.deepEqual(branches(main), expected);
  assert.deepEqual(branches(linked), expected);
  git('pack-refs', '--all');
  assert.deepEqual(branches(linked), expected);
  console.log('worktree-branches-check: passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
