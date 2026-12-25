/* The vault's logins, contacts and cards (docs/plans/vault/plan.md phases
   3 to 6): each kind validates and keeps its secret part sealed, the site
   rule tells a lookalike from the saved site, the four password exports
   import, and 1Password is used through op with its token kept off the
   command line. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createVault } = require('../src/main/vault.js');
const kinds = require('../src/shared/vault-kinds.js');
const { loginsFrom, parseCsv } = require('../src/main/vault-import.js');
const { askBeforeFill, refuseFill } = require('../src/main/vault-rules.js');
const { createOnePassword } = require('../src/main/onepassword.js');
const shellEnv = require('../src/main/shell-env.js');

let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };
const safeStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: (s) => Buffer.from(s, 'utf8').map((b) => b ^ 0x5a),
  decryptString: (buf) => Buffer.from(buf).map((b) => b ^ 0x5a).toString('utf8'),
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-fill-'));
const vault = createVault(path.join(dir, 'vault'), safeStorage, 'linux');
const onDisk = () => fs.readdirSync(path.join(dir, 'vault')).filter((f) => !f.startsWith('.'))
  .map((id) => fs.readFileSync(path.join(dir, 'vault', id, 'credential.json'), 'utf8')).join('\n');

try {
  {
    assert.match(vault.save({ name: 'Bad', kind: 'login', meta: { site: 'ftp://x' }, secret: 'pw' }).error, /site/);
    assert.match(vault.save({ name: 'Bad', kind: 'login', meta: { site: 'shop.example' } }).error, /password/);
    const login = vault.save({ name: 'Shop', kind: 'login', meta: { site: 'shop.example/login', username: 'ana@mail.example' }, secret: 'hunter2-long-pass' }).entry;
    assert.deepEqual(login.meta, { site: 'https://shop.example', username: 'ana@mail.example' });
    assert.equal(vault.field(login.id, 'password', undefined), 'hunter2-long-pass');
    assert.equal(vault.field(login.id, 'username', undefined), 'ana@mail.example');
    assert.equal(vault.field(login.id, 'cvc', undefined), null);
    assert.equal(vault.field(login.id, 'password', 'someone'), 'hunter2-long-pass', 'shared with everyone');
    assert.ok(!onDisk().includes('hunter2-long-pass'));
    pass('a login keeps its site and username readable and its password sealed');
  }

  let card;
  {
    assert.match(vault.save({ name: 'Bad', kind: 'card', fields: { number: '4242424242424241', expMonth: '1', expYear: '30' } }).error, /valid card/);
    assert.match(vault.save({ name: 'Bad', kind: 'card', fields: { number: '4242 4242 4242 4242', expMonth: '13', expYear: '30' } }).error, /month/);
    card = vault.save({ name: 'Visa', kind: 'card', fields: { number: '4242 4242 4242 4242', name: 'Ana Ray', expMonth: '3', expYear: '29', cvc: '123' }, access: ['ana'] }).entry;
    assert.deepEqual(card.meta, { brand: 'Visa', last4: '4242', exp: '03/29' });
    assert.equal(vault.field(card.id, 'number', 'ana'), '4242424242424242');
    assert.equal(vault.field(card.id, 'expiry', 'ana'), '03/29');
    assert.equal(vault.field(card.id, 'number', undefined), null, 'not shared with the person’s own chats');
    // An edit that leaves fields empty keeps them.
    assert.ok(vault.save({ id: card.id, name: 'Visa', kind: 'card', fields: { cvc: '999' }, access: ['ana'] }).entry);
    assert.equal(vault.field(card.id, 'cvc', 'ana'), '999');
    assert.equal(vault.field(card.id, 'number', 'ana'), '4242424242424242');
    assert.ok(!onDisk().includes('4242424242424242'));
    pass('a card validates, shows only brand, last four and expiry, and edits keep unchanged fields');
  }

  {
    assert.match(vault.save({ name: 'Empty', kind: 'contact', fields: {} }).error, /at least one/);
    const contact = vault.save({ name: 'Home', kind: 'contact', fields: { name: 'Ana Ray', email: 'ana@mail.example', postal: '190001' } }).entry;
    assert.equal(vault.field(contact.id, 'postal'), '190001');
    assert.deepEqual(vault.fillable(undefined).map((i) => i.kind).sort(), ['contact', 'login']);
    assert.ok(vault.fillable('ana').every((i) => !('value' in i)), 'fillable carries no values');
    const hidden = vault.values().map((v) => v.value);
    assert.ok(hidden.includes('hunter2-long-pass') && hidden.includes('4242424242424242'));
    assert.ok(!hidden.includes('Ana Ray'), 'contact details are not redacted out of ordinary text');
    pass('contact info fills, and the redactor hides passwords and card numbers only');
  }

  {
    const same = [['https://example.com', 'https://example.com/login'], ['https://example.com', 'https://accounts.example.com'], ['https://www.example.com', 'https://example.com']];
    for (const [a, b] of same) assert.ok(kinds.sameSite(a, b), `${a} ${b}`);
    const other = [['https://example.com', 'https://examp1e.com'], ['https://example.com', 'https://example.com.evil.test'], ['https://example.com', 'http://example.com'], ['https://bank.example', 'https://notbank.example']];
    for (const [a, b] of other) assert.ok(!kinds.sameSite(a, b), `${a} ${b}`);
    pass('the site rule accepts the saved site and its subdomains and refuses lookalikes and plain http');
  }

  {
    const exports = {
      chrome: 'name,url,username,password,note\nShop,https://shop.example/login,ana,pw-chrome,\n',
      bitwarden: 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,Shop,,,0,https://shop.example,ana,pw-bw,\n,,card,Visa,,,0,,,,\n',
      onepassword: '"Title","Url","Username","Password","OTPAuth","Favorite","Archived","Tags","Notes"\n"Shop","https://shop.example","ana","p,w ""1p""","","false","false","",""\n',
      safari: 'Title,URL,Username,Password,Notes,OTPAuth\nshop.example (ana),https://shop.example/,ana,pw-safari,,\n',
    };
    const want = { chrome: 'pw-chrome', bitwarden: 'pw-bw', onepassword: 'p,w "1p"', safari: 'pw-safari' };
    for (const [name, text] of Object.entries(exports)) {
      const { logins, error } = loginsFrom(text);
      assert.ok(!error, name);
      assert.equal(logins.length, 1, name);
      assert.equal(logins[0].site, 'https://shop.example', name);
      assert.equal(logins[0].username, 'ana', name);
      assert.equal(logins[0].password, want[name], name);
    }
    assert.equal(loginsFrom(exports.bitwarden).skipped, 1, 'a Bitwarden card is not a login');
    assert.match(loginsFrom('a,b\n1,2\n').error, /isn’t a passwords export/);
    assert.deepEqual(parseCsv('a,"b\nc"\r\n1,2'), [['a', 'b\nc'], ['1', '2']]);
    pass('Chrome, Bitwarden, 1Password and Safari exports import, quotes and all');
  }

  {
    const calls = [];
    const run = async (args, env) => {
      calls.push({ args, token: env.OP_SERVICE_ACCOUNT_TOKEN });
      if (args[0] === '--version') return '2.30.0';
      if (args[0] === 'vault') return '[]';
      if (args[0] === 'item' && args[1] === 'list') return JSON.stringify([{ id: 'abcdefghij1234567890', title: 'Bank', urls: [{ href: 'https://bank.example/login', primary: true }] }]);
      if (args[0] === 'item' && args[1] === 'get') return JSON.stringify({ fields: [{ purpose: 'USERNAME', value: 'ana' }, { purpose: 'PASSWORD', value: 'op-password-123' }] });
      throw new Error('unexpected');
    };
    shellEnv.ready = async () => {};
    const op = createOnePassword({ file: path.join(dir, '1password.json'), vault, run });
    assert.match((await op.connect({ mode: 'service', access: 'all' })).error, /token/);
    assert.ok((await op.connect({ mode: 'service', access: ['ana'], token: 'ops_secret_token' })).ok);
    assert.ok(calls.every((c) => !c.args.join(' ').includes('ops_secret_token')), 'the token is never an argument');
    assert.ok(!fs.readFileSync(path.join(dir, '1password.json'), 'utf8').includes('ops_secret_token'));
    assert.deepEqual(await op.items(undefined), [], 'not shared with the person’s own chats');
    const [item] = await op.items('ana');
    assert.equal(item.id, 'op:abcdefghij1234567890');
    assert.equal(item.meta.site, 'https://bank.example');
    assert.deepEqual(await op.fields(item.id, 'ana'), { username: 'ana', password: 'op-password-123' });
    assert.equal(await op.fields('op:../../etc', 'ana'), null);
    assert.equal(calls.at(-1).token, 'ops_secret_token', 'op gets the token in its environment');
    // Saving again without a token keeps it.
    assert.ok((await op.connect({ mode: 'service', access: 'all' })).ok);
    assert.equal(calls.at(-1).token, 'ops_secret_token');
    op.disconnect();
    assert.equal((await op.status()).connected, false);
    assert.ok(!vault.list().entries.some((e) => e.app === '1password'), 'disconnecting deletes the token');
    pass('1Password connects with a token kept in the vault, lists logins per teammate and reads one on demand');
  }
  {
    const at = (site, granted = false) => ({ host: kinds.hostOf(site), sites: [site], granted });
    const contact = { name: 'Home', kind: 'contact', meta: {} };
    const login = { name: 'Shop', kind: 'login', meta: { site: 'https://shop.example' } };
    const card = { name: 'Visa', kind: 'card', meta: { brand: 'Visa', last4: '4242' } };
    assert.match(askBeforeFill(contact, at('https://any.example')), /contact details \(Home\) on any\.example/);
    assert.match(askBeforeFill(card, at('https://any.example')), /ending 4242/);
    assert.match(askBeforeFill(login, at('https://sh0p.example')), /lookalike/);
    assert.equal(askBeforeFill(login, at('https://shop.example')), null, 'a login on its own site fills with no card');
    for (const item of [contact, card, login]) assert.equal(askBeforeFill(item, at('https://any.example', true)), null, 'Always is remembered');
    assert.match(askBeforeFill({ ...login, source: '1password' }, at('https://shop.example', true)), /1Password/);
    assert.match(refuseFill('plan'), /only looks/);
    for (const mode of ['ask', 'auto', 'bypass']) assert.equal(refuseFill(mode), null);
    pass('contact details are asked about like a card, and nothing is filled in Plan');
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${passed} checks passed`);
