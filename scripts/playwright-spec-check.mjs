/* The Playwright test made of a chat's recorded browser steps, and the log
   the steps are kept in, under plain node. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { rowsOf, specOf, specName } = require('../src/shared/playwright-spec.js');
const { createStepLog, before, after } = require('../src/main/step-log.js');

const role = (r, name, extra) => ({ by: 'role', role: r, name, ...extra });
const step = (tool, args = {}, extra) => ({ tool, args, page: 'http://localhost:4000/', tab: 'a', ...extra });
const shop = [
  step('navigate', { url: 'http://localhost:4000/cart?x=1' }, { page: '' }),
  step('fill', { target: 'e2', value: 'SAVE10' }, { at: role('textbox', 'Coupon code') }),
  step('evaluate'),
  step('click', { target: 'e3' }, { at: role('button', 'Apply') }),
  step('waitFor', { selector: '#message.ok' }),
  step('read', {}, { checks: [{ by: 'text', text: '$36.00' }, { by: 'text', text: 'SAVE10 applied: $4.00 off' }] }),
];

const rows = rowsOf(shop);
assert.deepEqual(rows.map((r) => [r.kind, r.on]), [['step', true], ['step', true], ['skip', false], ['step', true], ['step', true], ['check', false], ['check', false]]);
const picked = new Set([...rows.filter((r) => r.on).map((r) => r.id), rows.at(-1).id]);
assert.equal(specOf(rows, { title: 'Check the coupon', picked }), `import { test, expect } from '@playwright/test';

test.use({ baseURL: process.env.BASE_URL ?? 'http://localhost:4000' });

test('Check the coupon', async ({ page }) => {
  await page.goto('/cart?x=1');
  await page.getByRole('textbox', { name: 'Coupon code' }).fill('SAVE10');
  // Left out: Run a script (a script the agent ran is not something a person does).
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('#message.ok').first()).toBeVisible();
  await expect(page.getByText('SAVE10 applied: $4.00 off')).toBeVisible();
});
`);

const lines = (...steps) => specOf(rowsOf([step('navigate', { url: 'https://example.com/' }), ...steps])).split('\n').slice(4, -2).map((l) => l.trim());
const one = (...a) => lines(step(...a))[0];
assert.equal(one('fill', { target: 'e1' }, { secret: true, at: { by: 'label', text: 'Your password' } }), "await page.getByLabel('Your password').fill(process.env.TEST_YOUR_PASSWORD!);");
assert.equal(one('type', {}, { secret: true }), 'await page.keyboard.type(process.env.TEST_SECRET!);');
assert.equal(one('fill', { target: 'e1', value: 'it\'s "a" \\ b\nc' }, { at: { by: 'testid', id: 'note' } }), `await page.getByTestId('note').fill('it\\'s "a" \\\\ b\\nc');`);
assert.equal(one('press', { key: 'ctrl+a' }), "await page.keyboard.press('Control+a');");
assert.equal(one('press', { key: 'down' }), "await page.keyboard.press('ArrowDown');");
assert.equal(one('click', { target: 'e1', clickCount: 2, modifiers: ['ctrl'] }, { at: role('link', 'Home', { exact: true }) }), "await page.getByRole('link', { name: 'Home', exact: true }).click({ clickCount: 2, modifiers: ['Control'] });");
assert.equal(one('click', { target: 'e1' }, { at: { by: 'css', css: 'li.row', nth: 2, frames: ['#pay'] } }), "await page.frameLocator('#pay').locator('li.row').nth(2).click();");
assert.match(one('click', { x: 4, y: 5 }), /^\/\/ Left out: Click a point/);
assert.match(one('click', { target: 'f3e1' }), /^\/\/ Left out: Click an element \(no locator/);
assert.match(one('upload', { target: 'e1' }), /^\/\/ Left out/);

// A page that was open before the first step is opened by the test.
assert.match(specOf(rowsOf([step('click', { target: 'e1' }, { at: role('button', 'Go') })])), /goto\('\/'\);\n {2}await page\.getByRole\('button', \{ name: 'Go' \}\)\.click/);
// A site that is not on this computer keeps its whole address.
assert.doesNotMatch(specOf(rowsOf([step('navigate', { url: 'https://example.com/a' })])), /baseURL/);

assert.equal(specName('Check the coupon: does it work?'), 'tests/check-the-coupon-does-it-work.spec.ts');
assert.equal(specName('../../etc'), 'tests/etc.spec.ts');
assert.equal(specName('日本'), 'tests/browser-check.spec.ts');

// What is written down of a step.
const pane = (found, checks = []) => ({ state: () => ({ url: 'http://localhost:4000/' }), searchEngine: () => undefined, locate: async () => found, fresh: async () => checks });
const secret = await before(pane({ at: { by: 'label', text: 'Password' }, secret: true }), 'fill', { target: 'e1', value: 'hunter2' });
assert.ok(secret.secret && !JSON.stringify(secret).includes('hunter2'), 'a password is never recorded');
assert.ok(!JSON.stringify(await before(pane({ secret: true }), 'type', { text: 'hunter2' })).includes('hunter2'), 'nor one typed into the field that has the keyboard');
assert.ok(!JSON.stringify(await before(pane({}), 'evaluate', { code: 'secret()' })).includes('secret()'));
assert.equal((await before(pane({}), 'navigate', { url: '3000' })).args.url, 'http://localhost:3000');
assert.equal(await before(pane({}), 'screenshot', {}), null);
const lost = await before({ ...pane({}), locate: async () => { throw new Error('gone'); } }, 'click', { target: 'e9' });
assert.deepEqual([lost.tool, lost.at], ['click', undefined], 'a page that does not answer loses the locator, not the step');
assert.equal(await after(pane({}, []), { tool: 'read' }), null, 'a look that found nothing new is not kept');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-steps-'));
try {
  const log = createStepLog(dir);
  log.append('../a', { tool: 'back' });
  log.append('b', { tool: 'reload' });
  assert.deepEqual(fs.readdirSync(dir), ['browser-steps'], 'a session id cannot name a file elsewhere');
  assert.deepEqual(log.read(['../a', 'none', 'b']).map((s) => s.tool), ['back', 'reload']);
  log.copy('b', 'c');
  log.forget('b');
  assert.deepEqual([log.read(['b']).length, log.read(['c']).length], [0, 1]);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

console.log('ok');
