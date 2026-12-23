/* Asking the person for a login in the chat (docs/plans/vault/plan.md, phase
   7), and what keeps it from the agent: the request card's rules, items
   sealed whole on disk, the guard over a page that holds a filled value, and
   the snapshot that gives only what changed. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createVault } = require('../src/main/vault.js');
const { createVaultAsk } = require('../src/main/vault-ask.js');
const { SecretGuard } = require('../src/main/secret-guard.js');
const { snapshotDiff } = require('../src/shared/snapshot-diff.js');
const { createTabRouter } = require('../src/main/tab-router.js');
const vaultTool = require('../src/shared/vault-tool.js');

let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };
let unlocked = true;
const safeStorage = {
  isEncryptionAvailable: () => unlocked,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: (s) => Buffer.from(s, 'utf8').map((b) => b ^ 0x5a),
  decryptString: (buf) => Buffer.from(buf).map((b) => b ^ 0x5a).toString('utf8'),
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-ask-'));
const root = path.join(dir, 'vault');
const files = () => fs.readdirSync(root).filter((f) => !f.startsWith('.')).map((id) => path.join(root, id, 'credential.json'));
const onDisk = () => files().map((f) => fs.readFileSync(f, 'utf8')).join('\n');

const ANA = { id: 'ana', name: 'Ana' };
const SITE = 'https://shop.example';
try {
  const vault = createVault(root, safeStorage, 'linux');
  const shown = [];
  const settled = [];
  const make = (waitMs) => createVaultAsk({ vault, show: (c) => shown.push(c), settled: (s) => settled.push(s), waitMs });
  const asks = make();
  const spec = { chat: 'c1', kind: 'login', site: SITE, reason: 'To order', teammate: ANA, offers: [] };

  {
    const first = asks.ask(spec);
    const again = asks.ask({ ...spec });
    assert.equal(shown.length, 1, 'asked twice, shown once');
    const { id } = shown[0];
    assert.ok(asks.waitingIn('c1') && !asks.waitingIn('c2') && asks.has(id));
    assert.ok(asks.provide({ id, username: 'ana@mail.example', password: '' }).error, 'no password');
    assert.ok(asks.has(id), 'a refused answer leaves the card up');
    assert.deepEqual(asks.provide({ id, username: 'ana@mail.example', password: 'hunter2-long-pass', site: 'https://evil.example', kind: 'card' }), { ok: true });
    const { item } = await first;
    assert.deepEqual(await again, { item });
    assert.deepEqual(Object.keys(item).sort(), ['id', 'name']);
    assert.equal(item.name, 'shop.example', 'named after the site, not after what was typed');
    const [entry] = vault.saved('login', SITE, 'ana');
    assert.equal(entry.meta.site, SITE, 'the window cannot change whose login it is');
    assert.deepEqual(entry.access, ['ana']);
    assert.equal(vault.field(item.id, 'password', 'ana'), 'hunter2-long-pass');
    assert.equal(vault.field(item.id, 'password', 'ben'), null, 'only the teammate that asked');
    assert.deepEqual(settled.at(-1), { chat: 'c1', id, decision: 'allow' });
    assert.ok(asks.provide({ id, password: 'x' }).error, 'answered once');
    pass('a login typed into the card is saved for that teammate and site, and the agent hears an id and the site');
  }

  {
    const disk = onDisk();
    for (const word of ['hunter2-long-pass', 'ana@mail.example', 'shop.example']) assert.ok(!disk.includes(word), `${word} is not on disk`);
    const said = JSON.stringify(shown);
    for (const word of ['hunter2-long-pass', 'ana@mail.example']) assert.ok(!said.includes(word));
    pass('neither the file nor what the phone is sent has the password, the username or the site');
  }

  {
    // Ben has nothing for the site; the person has Ana's.
    const offers = vault.saved('login', SITE, 'ben').filter((i) => !i.allowed);
    assert.equal(offers.length, 1);
    const wait = asks.ask({ ...spec, chat: 'c2', teammate: { id: 'ben', name: 'Ben' }, offers });
    const { id } = shown.at(-1);
    assert.ok(!JSON.stringify(shown.at(-1)).includes('ana@'), 'the broadcast names no offer');
    assert.equal(asks.card(id).offers[0].detail, 'ana@mail.example');
    assert.ok(asks.provide({ id, use: 'something-else' }).error);
    assert.ok(asks.provide({ id, use: offers[0].id }).ok);
    assert.equal((await wait).item.id, offers[0].id);
    assert.equal(vault.field(offers[0].id, 'password', 'ben'), 'hunter2-long-pass');
    assert.equal(vault.field(offers[0].id, 'password', 'cat'), null);
    pass('an item the person has is offered on the card alone, and shared with one more teammate');
  }

  {
    const old = vault.saved('login', SITE, 'ana')[0];
    const wait = asks.ask({ ...spec, replace: old });
    assert.ok(asks.provide({ id: shown.at(-1).id, username: 'ana@mail.example', password: 'a-newer-long-pass' }).ok);
    assert.equal((await wait).item.id, old.id);
    assert.equal(vault.field(old.id, 'password', 'ben'), 'a-newer-long-pass');
    assert.equal(vault.list().entries.length, 1);
    pass('a login the site refused is replaced in place and stays shared as it was');
  }

  {
    const code = { chat: 'c1', kind: 'code', site: SITE, field: 'e4', teammate: ANA };
    const one = asks.ask(code);
    const two = asks.ask(code);
    assert.ok(asks.provide({ id: shown.at(-1).id, code: ' 482913 ' }).ok);
    assert.deepEqual([await one, await two], [{ code: '482913' }, { typed: true }]);
    assert.ok(!onDisk().includes('482913') && vault.list().entries.length === 1);
    const no = asks.ask(spec);
    assert.equal(asks.refuse(shown.at(-1).id, 'c2'), false, 'another chat cannot answer it');
    assert.equal(asks.refuse(shown.at(-1).id, 'c1'), true);
    assert.equal(await no, null);
    const stopped = asks.ask(spec);
    asks.stopChat('c1');
    assert.equal(await stopped, null);
    // The wait is kept short of letting the process exit, so hold it open.
    const hold = setTimeout(() => {}, 2000);
    assert.equal(await make(20).ask(spec), null, 'nobody came');
    clearTimeout(hold);
    pass('a code is handed over once and never saved; no, Stop and nobody there all answer the agent');
  }

  {
    // One saved by an earlier release, in the clear but for its password.
    const [file] = files();
    const now = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { name, meta } = JSON.parse(safeStorage.decryptString(Buffer.from(now.details, 'base64')));
    fs.writeFileSync(file, JSON.stringify({ name, sealed: now.sealed, kind: now.kind, meta, access: now.access }));
    const later = createVault(root, safeStorage, 'linux');
    assert.ok(onDisk().includes('ana@mail.example'));
    assert.equal(later.saved('login', SITE, 'ana').length, 1, 'read before it is moved');
    assert.equal(later.sealDetails(), 1);
    assert.equal(later.sealDetails(), 0);
    assert.ok(!onDisk().includes('ana@mail.example') && !onDisk().includes('shop.example'));
    assert.equal(later.saved('login', SITE, 'ana')[0].meta.username, 'ana@mail.example');
    unlocked = false;
    const before = onDisk();
    const locked = createVault(root, safeStorage, 'linux');
    assert.equal(locked.sealDetails(), 0);
    assert.ok(locked.list().entries.every((e) => e.unreadable && e.name === 'Locked item'));
    assert.deepEqual(locked.fillable('ana'), []);
    assert.equal(onDisk(), before);
    unlocked = true;
    pass('items saved before are encrypted whole, and a locked keyring shows none and changes none');
  }

  {
    const g = new SecretGuard();
    assert.equal(g.refuses('evaluate', {}), null);
    g.add('shop.example password', 'password', 'hunter2 & "long"');
    g.add('Card number', 'number', '4242424242424242');
    g.add('Card cvc', 'cvc', '123');
    for (const tool of ['evaluate', 'html', 'record']) assert.ok(g.refuses(tool, {}), tool);
    assert.ok(g.refuses('press', { key: 'ctrl+c' }) && !g.refuses('press', { key: 'Enter' }));
    assert.ok(g.refuses('click', { target: 'input[value^="h"]' }) && !g.refuses('click', { target: 'e4' }));
    assert.ok(!g.refuses('snapshot', {}));
    const v = 'hunter2 & "long"';
    const leaks = [v, encodeURIComponent(v), JSON.stringify(v), Buffer.from(v).toString('base64'), Buffer.from(v).toString('hex'), [...v].reverse().join(''), '4242 4242-4242 4242'];
    const out = JSON.stringify(g.scrub({ result: { rows: leaks.map((text) => ({ text })) }, url: `https://x.example/?p=${encodeURIComponent(v)}` }));
    assert.ok(!/hunter2|4242|2retnuh/.test(out) && !out.includes(Buffer.from(v).toString('base64').replace(/=+$/, '')), out);
    const clean = { a: ['nothing here', 123] };
    assert.equal(g.scrub(clean), clean, 'a result with nothing in it is the same object');
    g.holding = false;
    assert.equal(g.refuses('evaluate', {}), null);
    assert.ok(!g.text(v).includes('hunter2'), 'still masked once the form is gone');
    pass('a page holding a value cannot be read whole, and every encoding of it is masked');
  }

  {
    const lines = Array.from({ length: 30 }, (_, i) => `- link "Item ${i}" [ref=e${i + 1}]`);
    assert.match(snapshotDiff(lines, lines), /^no changes \(30 lines/);
    const next = [...lines.slice(0, 5), '- button "Pay" [ref=e40]', ...lines.slice(5, 29)];
    next[1] = '- link "Item one" [ref=e2]';
    const diff = snapshotDiff(lines, next);
    assert.match(diff, /~ - link "Item one" \[ref=e2\]/);
    assert.match(diff, /after \[ref=e5\]:\n\+ - button "Pay" \[ref=e40\]/);
    assert.match(diff, /gone: e30$/);
    assert.equal(snapshotDiff(lines, lines.map((l) => l.replace(/ref=e/, 'ref=e9'))), null, 'another page is given whole');
    pass('a page read again comes back as what changed');
  }

  {
    const tabs = new Map([['person', { chat: 'c1' }]]);
    let n = 0;
    const made = [];
    const router = createTabRouter({
      has: (t) => tabs.has(t),
      ofChat: (c) => [...tabs].filter(([, r]) => r.chat === c).map(([t]) => t),
      defaultTab: () => 'person',
      newTab: (_d, chat, opts) => { const t = `t${++n}`; tabs.set(t, { chat, mate: !!opts.mate }); made.push(opts); return t; },
      mateTab: (c) => [...tabs].find(([, r]) => r.chat === c && r.mate)?.[0] || null,
      isMateTab: (t) => !!tabs.get(t)?.mate,
    });
    const mate = { id: 'main:c1', label: 'Ana', chat: 'c1', mate: true };
    assert.equal(router.tabFor(mate, 'snapshot', '/', { pageChange: false }), 'person', 'it can read what the person has open');
    assert.equal(router.tabFor(mate, 'click', '/', { pageChange: true }), 'person');
    assert.equal(router.tabFor(mate, 'navigate', '/', { pageChange: true }), 't1', 'but opens pages in its own');
    assert.equal(router.tabFor(mate, 'navigate', '/', { pageChange: true }), 't1');
    assert.equal(made[0].activate, false);
    const person = { id: 'main:x', label: 'the main thread', chat: 'c1' };
    assert.equal(router.tabFor(person, 'navigate', '/', { pageChange: true }), 'person', 'an ordinary chat is as it was');
    const fresh = { ...mate, id: 'main:c9', chat: 'c9' };
    assert.equal(router.tabFor(fresh, 'snapshot', '/', { pageChange: false }), 't2');
    assert.ok(made.every((o) => o.activate === false && o.mate));
    pass('a teammate opens pages in its own background tab and never over the person’s');
  }

  {
    for (const name of vaultTool.NAMES) assert.ok(vaultTool.vaultTool(`mcp__conn__${name}`) && vaultTool.isRoute(name));
    assert.ok(!vaultTool.isRoute('fill'));
    pass('all three vault tools are known by name');
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${passed} checks passed`);
