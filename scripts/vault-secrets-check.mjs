/* Vault environment secrets (docs/plans/vault/plan.md, phase 1): they are
   validated, never listed with their values, reach only the chats their
   access names, keep their value when edited without one, and the redactor
   hides every value in what Conn shows or writes. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createVault } = require('../src/main/vault.js');
const { createRedactor } = require('../src/main/redact.js');

let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };

// A stand-in for Electron's safeStorage that is plainly not plaintext.
const safeStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: (s) => Buffer.from(s, 'utf8').map((b) => b ^ 0x5a),
  decryptString: (buf) => Buffer.from(buf).map((b) => b ^ 0x5a).toString('utf8'),
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-check-'));
const vault = createVault(dir, safeStorage, 'linux');
const secret = (over) => vault.save({ name: 'Stripe', secret: 'sk_test_0123456789', kind: 'secret', meta: { env: 'STRIPE_KEY' }, ...over });

try {
  {
    const bad = [
      [{ meta: { env: '1BAD' } }, /letters, digits/],
      [{ meta: { env: 'HAS SPACE' } }, /letters, digits/],
      [{ meta: { env: 'PATH' } }, /Conn or the agent needs/],
      [{ meta: { env: 'CONN_TOKEN' } }, /Conn or the agent needs/],
      [{ meta: { env: 'LD_PRELOAD' } }, /Conn or the agent needs/],
      [{ secret: 'a\0b' }, /NUL/],
      [{ access: 'some' }, /who can use/i],
      [{ access: [42] }, /who can use/i],
      [{ kind: 'nope' }, /Unknown kind/],
    ];
    for (const [over, message] of bad) assert.match(secret(over).error || '', message, JSON.stringify(over));
    assert.equal(vault.list().entries.length, 0);
    pass('bad variable names, reserved names, NUL values, access and kinds are refused');
  }

  let everyone;
  {
    everyone = secret().entry;
    assert.deepEqual(everyone.meta, { env: 'STRIPE_KEY' });
    assert.equal(everyone.access, 'all');
    const listed = JSON.stringify(vault.list());
    assert.ok(!listed.includes('sk_test_0123456789'), 'list carries no value');
    const file = fs.readFileSync(path.join(dir, everyone.id, 'credential.json'), 'utf8');
    assert.ok(!file.includes('sk_test_0123456789'), 'the file holds the value sealed');
    assert.match(secret({ name: 'Other' }).error, /already sets STRIPE_KEY/);
    pass('a secret saves sealed, lists without its value, and its variable name is unique');
  }

  {
    const only = vault.save({ name: 'Ana only', secret: 'ana-secret-value', kind: 'secret', meta: { env: 'ANA_KEY' }, access: ['ana'] }).entry;
    assert.deepEqual(vault.envFor(undefined).env, { STRIPE_KEY: 'sk_test_0123456789' });
    assert.deepEqual(vault.envFor('ana').env, { STRIPE_KEY: 'sk_test_0123456789', ANA_KEY: 'ana-secret-value' });
    assert.deepEqual(vault.envFor('bo').env, { STRIPE_KEY: 'sk_test_0123456789' });
    assert.deepEqual(vault.envFor('ana').names.map((n) => n.env).sort(), ['ANA_KEY', 'STRIPE_KEY']);
    // An app's credential and a plain one never reach an agent.
    vault.save({ name: 'GitHub', secret: 'gho_apptoken_123' }, 'github');
    vault.save({ name: 'Plain', secret: 'plain-credential' });
    assert.deepEqual(Object.keys(vault.envFor('ana').env).sort(), ['ANA_KEY', 'STRIPE_KEY']);
    // Narrowing access takes it away from the person's own chats.
    assert.ok(vault.save({ id: everyone.id, name: 'Stripe', kind: 'secret', meta: { env: 'STRIPE_KEY' }, access: ['bo'] }).entry);
    assert.deepEqual(vault.envFor(undefined).env, {});
    assert.deepEqual(vault.envFor('bo').env, { STRIPE_KEY: 'sk_test_0123456789' }, 'the value was kept');
    vault.remove(only.id);
    assert.deepEqual(vault.envFor('ana').env, {});
    pass('each chat gets only the secrets its access names, and edits and deletes reach the next session');
  }

  {
    assert.match(vault.save({ id: everyone.id, name: 'Stripe', secret: 'x' }).error, /keeps its kind/);
    pass('an item keeps its kind');
  }

  {
    const redact = createRedactor(() => vault.values());
    const message = { type: 'user', content: [{ type: 'tool_result', content: 'key=sk_test_0123456789\n' }] };
    const out = redact(message);
    assert.equal(out.content[0].content, 'key=[vault: Stripe]\n');
    assert.equal(message.content[0].content, 'key=sk_test_0123456789\n', 'the original is not changed');
    const clean = { a: ['nothing here'] };
    assert.equal(redact(clean), clean, 'an untouched payload comes back as it was');
    // Short values would match by chance, so they are left alone.
    vault.save({ name: 'Pin', secret: '1234', kind: 'secret', meta: { env: 'PIN' } });
    assert.equal(redact('1234'), '1234');
    pass('the redactor hides every long value and leaves the rest alone');
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${passed} checks passed`);
