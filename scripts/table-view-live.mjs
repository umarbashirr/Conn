/* The buttons on a table in a reply and in its full view (chat-table.jsx),
   pressed through the X server the way a person's click arrives, with the
   browser pane shut and open. The full view once lay under its own header row,
   which took every click meant for Copy, Download and Close. Needs a built
   renderer: `npx vite build` first.
     node scripts/table-view-live.mjs */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { boot, stop, evaluate, click, say, invoke, key, shot } from '../.claude/skills/verify/drive.mjs';

const SHOTS = process.env.CONN_VERIFY_SHOTS || path.join(os.tmpdir(), 'verify-evidence');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(detail)}`}`);
  if (!ok) failures.push(name);
};

const row = (cells) => `| ${cells.join(' | ')} |`;
const table = (heads, rows) => [row(heads), row(heads.map(() => '---')), ...rows.map(row)].join('\n');
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const SMALL = table(['#', 'State', 'How we know', 'Data source', 'Built today?'], [
  ['1', '**Tracker unplugged**', 'The power-cut logic confirmed a cut', 'Health chip `UNPLUGGED`, or the tracker row says power cut (`trackStatus 3`)', 'Yes. Checked **before** video starts, and video is not attempted.'],
  ['2', '**Not reporting**', 'The tracker has sent nothing for too long', 'Health chip `NOT_REPORTING` / `MODEM_HANG`, plus the last-packet time', 'Yes. Checked before video, with a "Try anyway" button.'],
  ['3', '**Ignition off**', 'The video attempt failed, **and** the last packet says ignition 0, **and** the tracker is still reporting', 'Last packet\'s ignition flag plus the failed attempt', 'Partly. Ignition is read, but there is no dedicated message yet.'],
  ['4', '**Network blocked**', 'The tracker is fresh and ignition is on, so the camera should answer, but **this browser** cannot reach the video service', 'A small connection test from the browser to the video service', 'New, needs building.'],
]);
const LONG = table(['Order', 'Customer', 'Status', 'Total'], range(60, (i) => [`A-${1000 + i}`, `Customer ${i}`, i % 3 ? 'Shipped' : 'Waiting for stock', `$${i * 7}.00`]));
const WIDE = table(range(15, (i) => `Column ${i}`), range(6, (r) => range(15, (c) => `Row ${r}, value ${c}`)));
const TINY = table(['a', 'b'], [['1', 'x, y']]);
const REPLY = ['States', SMALL, 'Orders', LONG, 'Readings', WIDE, '```mermaid\ngraph LR\n  A[api] --> B[web]\n```', 'Last', TINY].join('\n\n');

const VIEW = '.conn-table-view';
const site = http.createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Shop</title><body style="background:#cde"><h1>A page in the pane</h1>'); });
await new Promise((r) => { site.listen(0, '127.0.0.1', r); });
const began = Date.now();
const s = await boot();
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-table-view-'));
try {
  const page = (code) => evaluate(s, code, { awaitPromise: true });
  const main = (code) => evaluate(s, code, { main: true, awaitPromise: true });
  const until = async (code, ms = 4000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if (await page(code)) return true;
    return false;
  };
  const is = (sel) => `!!document.querySelector(${JSON.stringify(sel)})`;
  const press = (target) => click(s, target, { native: true });
  const pick = async (label) => {
    const item = `[...document.querySelectorAll('[role=menuitem]')].find((e) => e.textContent === ${JSON.stringify(label)})`;
    await until(`!!${item}`);
    await sleep(200);
    await press(label);
  };
  // The nth table's own button, marked so a selector can name it.
  const chatButton = async (n, name) => {
    await page(`(() => {
      document.querySelectorAll('[data-hit]').forEach((e) => e.removeAttribute('data-hit'));
      const w = document.querySelectorAll('[data-streamdown=table-wrapper]')[${n}];
      w.scrollIntoView({ block: w.offsetHeight > 400 ? 'start' : 'center' });
      w.querySelector('button[title="${name}"]').setAttribute('data-hit', '');
      return 1;
    })()`);
    await sleep(250);
    return 'css=[data-hit]';
  };
  const openView = async (n) => {
    await press(await chatButton(n, 'Open full view'));
    const up = await until(is(VIEW));
    await sleep(300);
    return up;
  };
  const shut = async () => { const gone = await until(`!${is(VIEW)}`); await sleep(150); return gone; };
  const clipboard = () => main('electron.clipboard.readText()');
  const copies = async (label, button, menu, want, shotName) => {
    await main('electron.clipboard.writeText("").then(() => 1)');
    await press(button);
    // The word is up for two seconds, less than a click and a look can take
    // here, so it is watched for, and held when it is wanted in a picture.
    await page(`(() => {
      window.__said = false;
      window.__watch?.disconnect();
      window.__watch = new MutationObserver(() => { if (${is('button[title="Copied"]')}) window.__said = true; });
      window.__watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['title'] });
      window.__timeout ||= window.setTimeout;
      window.setTimeout = (f, ms, ...a) => window.__timeout.call(window, f, ms === 2000 && ${!!shotName} ? 6000 : ms, ...a);
      return 1;
    })()`);
    await pick(menu);
    const said = await until('window.__said', 1500);
    if (shotName) await shot(s, path.join(SHOTS, shotName));
    const text = await clipboard();
    check(`${label}: copy as ${menu} says Copied and fills the clipboard`, said && text.startsWith(want), { said, text: text.slice(0, 80) });
    await until(`!${is('button[title="Copied"]')}`, 8000);
  };
  const saves = async (label, button, menu, file, want) => {
    await main('(globalThis.__saved = "", 1)');
    await press(button);
    await pick(menu);
    let got = '';
    for (let i = 0; i < 40 && !got; i++) { await sleep(50); got = await main('globalThis.__saved'); }
    const text = got ? fs.readFileSync(path.join(downloads, file), 'utf8') : '';
    check(`${label}: download as ${menu} saves ${file}`, got === file && text.startsWith(want), { got, text: text.slice(0, 80) });
  };

  await main(`(electron.session.defaultSession.on('will-download', (_e, item) => {
    item.setSavePath(${JSON.stringify(downloads)} + '/' + item.getFilename());
    item.once('done', () => { globalThis.__saved = item.getFilename(); });
  }), 1)`);
  await say(s, REPLY, { prompt: 'states' });
  await until(`document.querySelectorAll('[data-streamdown=table-wrapper]').length === 4 && ${is('[data-streamdown=mermaid-block] svg')}`, 15000);
  await click(s, 'Later', { wait: 300 }).catch(() => {});

  // In the chat, on a table too short to hold the menu.
  await copies('in the chat', await chatButton(3, 'Copy table'), 'TSV', 'a\tb\n1\tx, y');
  await saves('in the chat', await chatButton(3, 'Download table'), 'Markdown', 'table.md', '| a | b |');

  for (const pane of ['shut', 'open']) {
    if (pane === 'open') {
      await invoke(s, 'navigate', { url: `http://127.0.0.1:${site.address().port}/` });
      await until(`(document.querySelector('#paneslot')?.getBoundingClientRect().width || 0) > 100`);
      await sleep(600);
    }
    const at = `full view, browser ${pane}`;
    check(`${at}: opens`, await openView(0), 'no dialog');
    await shot(s, path.join(SHOTS, `table-view-small-browser-${pane}.png`));
    if (pane === 'open') check(`${at}: the page behind it is a still`, await until(is('#paneslot .pane-still')), 'the live page is over the table');
    const inside = await page(`document.querySelector('${VIEW}').contains(document.activeElement)`);
    check(`${at}: focus goes in`, inside, inside);
    const button = (name) => `css=${VIEW} button[title="${name}"]`;
    await copies(at, button('Copy table'), 'Markdown', '| # | State |', pane === 'shut' && 'table-view-copied.png');
    if (pane === 'shut') {
      check(`${at}: the copy carries a table for documents`, (await main('electron.clipboard.read().then((items) => items[0].getType("text/html")).then((b) => b.text())')).includes('<table'), 'no table');
      await copies(at, button('Copy table'), 'CSV', '#,State,How we know');
      await saves(at, button('Download table'), 'Markdown', 'table.md', '| # | State |');
    }
    await saves(at, button('Download table'), 'CSV', 'table.csv', '\uFEFF#,State');
    await press(button('Close'));
    check(`${at}: Close closes it`, await shut(), 'still open');
    const back = await page('document.activeElement?.title || ""');
    check(`${at}: focus comes back`, back === 'Open full view', back);
    await openView(0);
    await key(s, 'Escape');
    check(`${at}: Escape closes it`, await shut(), 'still open');
    await openView(0);
    // The top strip of the window, a drag region when nothing is over it.
    await press('xy=560,18');
    check(`${at}: a click outside, on the title strip, closes it`, await shut(), 'still open');
    if (pane === 'open') check(`${at}: the page comes back`, await until(`!${is('#paneslot .pane-still')}`), 'still a still');
  }
  await invoke(s, 'preview', { open: false });
  await sleep(400);

  const GEO = `(() => {
    const v = document.querySelector('${VIEW}'), sc = v.querySelector('[role=region]');
    const r = v.getBoundingClientRect(), top = sc.getBoundingClientRect().top;
    sc.scrollTo(1e6, 1e6);
    const th = v.querySelector('th').getBoundingClientRect().top;
    const got = { fits: r.left >= 8 && r.top >= 8 && r.right <= innerWidth - 8 && r.bottom <= innerHeight - 8, headerStays: Math.abs(th - top) < 1.5, down: sc.scrollTop > 0, across: sc.scrollLeft > 0,
      cells: Math.min(...[...v.querySelectorAll('td')].map((e) => e.offsetHeight)), covered: document.elementFromPoint(r.right - 30, r.top + 25)?.closest('button')?.title };
    return JSON.stringify(got);
  })()`;
  const looks = async (n, name, want) => {
    await openView(n);
    await shot(s, path.join(SHOTS, `table-view-${name}.png`));
    const geo = JSON.parse(await page(GEO));
    await sleep(150);
    await shot(s, path.join(SHOTS, `table-view-${name}-scrolled.png`));
    check(`${name}: fits the window, header stays, scrolls where it should`, geo.fits && geo.headerStays && geo.covered === 'Close' && Object.entries(want).every(([k, v]) => geo[k] === v), geo);
    await key(s, 'Escape');
    await shut();
  };
  await looks(1, '60-rows', { down: true, across: false });
  await looks(2, '15-columns', { down: false, across: true });
  const theme = await page('document.documentElement.dataset.theme');
  await page(`(document.documentElement.dataset.theme = ${JSON.stringify(theme === 'dark' ? 'light' : 'dark')}, 1)`);
  await looks(0, 'other-theme', { down: false });
  await main(`(electron.BrowserWindow.getAllWindows().find((w) => /index\\.html/.test(w.webContents.getURL())).setSize(800, 520), 1)`);
  await sleep(600);
  await looks(0, 'narrow', { across: true });
  await looks(2, 'narrow-15-columns', { across: true });

  // The diagram's own full view, which Streamdown draws.
  await page(`(document.querySelector('[data-streamdown=mermaid-block]').scrollIntoView({ block: 'center' }), 1)`);
  await sleep(250);
  const DIAGRAM = '[data-streamdown=mermaid-fullscreen]';
  await press('css=[data-streamdown=mermaid-block] button[title="View fullscreen"]');
  await until(is(DIAGRAM));
  await sleep(300);
  await press(`css=${DIAGRAM} button[title="Download diagram"]`);
  check('diagram: Download opens its menu', await until(is(`${DIAGRAM} button[title="Download diagram as SVG"]`), 1500), 'no menu');
  await press('xy=400,18');
  await sleep(200);
  check('diagram: a click on the title strip reaches it', !(await page(is(`${DIAGRAM} button[title="Download diagram as SVG"]`))), 'the menu is still up');
} finally {
  await stop(s);
  site.close();
  fs.rmSync(downloads, { recursive: true, force: true });
}
if (failures.length) { console.log(`${failures.length} failed`); process.exit(1); }
console.log(`table-view-live: all passed in ${Math.round((Date.now() - began) / 1000)}s`);
process.exit(0);
