import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-marks-check-'));
process.env.HOME = home;
const require = createRequire(import.meta.url);
try {
  const pinned = require('../src/main/pinned.js');
  const completed = require('../src/main/completed.js');
  for (const id of ['abcd1234-0000-4000-8000-000000000001', 'opencode-chat-0001']) {
    assert.equal(pinned.setPinned(id, true), true);
    assert.equal(completed.setCompleted(id, true), true);
    assert.ok(Object.hasOwn(pinned.all(), id));
    assert.ok(Object.hasOwn(completed.all(), id));
    assert.equal(pinned.setPinned(id, false), false);
    assert.equal(completed.setCompleted(id, false), false);
  }
  for (const id of ['../outside', 'short', 'a'.repeat(129)]) {
    assert.throws(() => pinned.setPinned(id, true));
    assert.throws(() => completed.setCompleted(id, true));
  }
  console.log('Chat mark ID checks passed');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
