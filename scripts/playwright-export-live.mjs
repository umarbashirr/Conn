/* Live proof of Save as Playwright test. Boots Conn hidden, has the agent use
   a coupon on the shop page and then a page made to be hard to write locators
   for, saves both tests from the dialog, and runs them with Playwright.

     npx vite build && PLAYWRIGHT_DIR=<folder> node scripts/playwright-export-live.mjs

   Conn does not depend on Playwright. PLAYWRIGHT_DIR is any folder where
   `npm i @playwright/test && npx playwright install chromium` was run.
   PLAYWRIGHT_CHROME names another Chromium to run them in. Without
   PLAYWRIGHT_DIR the tests are made and checked, and not run. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { boot, stop, evaluate, invoke, say, click, key, type } from '../.claude/skills/verify/drive.mjs';

const HARD = `<!doctype html><title>Hard</title>
<nav><a href="#a">Save</a></nav>
<button>Save</button> <button>Save draft</button>
<button aria-label="Close panel"><svg width="9" height="9"><path d="M0 0h9"/></svg></button>
<button><span aria-hidden="true">★</span> <b>Star</b> it</button>
<ul><li><button>Remove</button></li><li><button>Remove</button></li></ul>
<label>Password <input type="password"></label>
<label for="size">Size</label><select id="size"><option value="s">Small</option><option value="l">Large</option></select>
<div data-testid="card" onclick="log('card')" style="width:40px;height:20px"></div>
<p onclick="log('para')">Only <i>this</i> paragraph</p>
<iframe id="inner" srcdoc="<button onclick=&quot;parent.log('framed')&quot;>Inside</button>"></iframe>
<output id="log"></output>
<script>
  function log(t) { const p = document.createElement('div'); p.textContent = 'did ' + t; document.querySelector('#log').append(p); }
  document.querySelectorAll('button').forEach((b, i) => b.addEventListener('click', () => log('button ' + i)));
  document.querySelector('input').addEventListener('input', (e) => log('password of ' + e.target.value.length));
  document.querySelector('select').addEventListener('change', (e) => log('size ' + e.target.value));
</script>`;

const shop = fs.readFileSync(new URL('../.claude/skills/verify/fixtures/shop/index.html', import.meta.url));
const server = createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(q.url === '/hard' ? HARD : shop); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://localhost:${server.address().port}`;
const s = await boot({ xvfb: true });
const inApp = (expr) => evaluate(s, expr, { awaitPromise: true });
const spec = () => inApp("document.querySelector('[data-slot=playwright-spec]')?.innerText || ''");
const settled = async (test) => { for (let i = 0; i < 50; i++) { if (await test()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('timed out'); };
const shut = () => settled(() => inApp("!document.querySelector('[data-slot=playwright-dialog]') && getComputedStyle(document.body).pointerEvents !== 'none'"));
// The menu once, then the palette: a toast lies over the menu after a save.
const open = async ({ menu = false } = {}) => {
  await shut();
  if (menu) {
    await click(s, 'More for this chat');
    await click(s, 'Save as Playwright test…');
  } else {
    await key(s, 'Ctrl+K');
    await type(s, 'Save as Playwright', { enter: true });
  }
  await settled(spec);
};
const save = async (file) => {
  await inApp("document.querySelector('[data-slot=playwright-dialog] input').select()");
  await evaluate(s, `document.execCommand('insertText', false, ${JSON.stringify(file)})`);
  await click(s, 'Save');
};
const refOf = async (line, nth = 0) => {
  const outline = await invoke(s, 'snapshot');
  return [...outline.matchAll(/^.*\[ref=(\w+)\].*$/gm)].filter((m) => m[0].includes(line))[nth][1];
};

try {
  await say(s, 'Looking.', { open: true, prompt: 'Check the coupon' });
  await invoke(s, 'navigate', { url });
  await invoke(s, 'fill', { target: await refOf('textbox'), value: 'SAVE10' });
  await invoke(s, 'click', { target: await refOf('button') });
  await invoke(s, 'waitFor', { selector: '#message.ok' });
  await invoke(s, 'text');
  await say(s, 'It works.');
  await open({ menu: true });
  await click(s, 'Expect “$36.00”');
  const coupon = await spec();
  assert.match(coupon, /getByRole\('textbox', \{ name: 'Coupon code' \}\)\.fill\('SAVE10'\)/);
  assert.match(coupon, /getByRole\('button', \{ name: 'Apply' \}\)\.click\(\)/);
  assert.match(coupon, /getByText\('\$36\.00'\)/);
  assert.doesNotMatch(coupon, /data-conn/);
  await save('tests/coupon.spec.ts');
  await settled(() => fs.existsSync(path.join(s.project, 'tests/coupon.spec.ts')));
  await open();
  await save('tests/coupon.spec.ts');
  await settled(() => inApp("document.querySelector('[data-slot=playwright-dialog] [role=alert]')?.innerText.includes('already there')"));
  await save('../outside.spec.ts');
  await settled(() => inApp("document.querySelector('[data-slot=playwright-dialog] [role=alert]')?.innerText.includes('inside the project')"));
  await key(s, 'Escape');

  await invoke(s, 'tabNew', { url: `${url}/hard` });
  for (const [line, nth] of [['button "Save"'], ['button "Save draft"'], ['button "Close panel"'], ['Star'], ['button "Remove"', 1]]) await invoke(s, 'click', { target: await refOf(line, nth) });
  await invoke(s, 'fill', { target: await refOf('Password'), value: 'hunter2' });
  await invoke(s, 'select', { target: '#size', value: 'Large' });
  for (const target of ['[data-testid=card]', 'p', await refOf('button "Inside"')]) await invoke(s, 'click', { target });
  await invoke(s, 'text');
  await open();
  for (const did of ['button 0', 'button 1', 'button 2', 'button 3', 'button 5', 'password of 7', 'size l', 'card', 'para', 'framed']) await click(s, `Expect “did ${did}”`);
  const hard = await spec();
  console.log(hard);
  assert.doesNotMatch(hard, /hunter2|data-conn/);
  assert.match(hard, /TEST_PASSWORD/);
  await save('tests/hard.spec.ts');
  await settled(() => fs.existsSync(path.join(s.project, 'tests/hard.spec.ts')));

  const dir = process.env.PLAYWRIGHT_DIR;
  if (dir) {
    const work = fs.mkdtempSync(path.join(dir, 'conn-export-'));
    try {
      fs.cpSync(path.join(s.project, 'tests'), work, { recursive: true });
      const launch = process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : {};
      fs.writeFileSync(path.join(work, 'playwright.config.ts'), `export default { timeout: 15000, use: { launchOptions: ${JSON.stringify(launch)} } };\n`);
      const code = await new Promise((r) => spawn('npx', ['playwright', 'test', '--reporter=list', '-c', work], { cwd: dir, stdio: 'inherit', env: { ...process.env, TEST_PASSWORD: 'hunter2' } }).on('exit', r));
      assert.equal(code, 0, 'the saved tests pass under Playwright');
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
  } else console.log('PLAYWRIGHT_DIR is not set, so the tests were not run');
  console.log('ok');
} finally {
  await stop(s);
  server.close();
}
