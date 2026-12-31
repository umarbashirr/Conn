'use strict';
/* Turns the browser steps Conn recorded for a chat (main/step-log.js) into a
   Playwright test. The same steps always give the same file, and no model is
   asked for any of it.

   A step is { tool, args, page, tab } with, where they apply, `at` and `to`
   (locators), `secret` (the field's value was not recorded) and `checks`
   (locators of text that was new on the page when the agent read it).
   A locator is { by: 'role' | 'label' | 'testid' | 'text' | 'css', ... }, with
   `frames`, the CSS paths of the iframes it is in, outermost first. */

const LOCAL = /^(?:localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.localhost)$/;

const quote = (v) => `'${JSON.stringify(String(v)).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;
const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function locator(at) {
  const root = (at.frames || []).reduce((from, css) => `${from}.frameLocator(${quote(css)})`, 'page');
  const exact = at.exact ? ', { exact: true }' : '';
  switch (at.by) {
    case 'role': return `${root}.getByRole(${quote(at.role)}, { name: ${quote(at.name)}${at.exact ? ', exact: true' : ''} })`;
    case 'label': return `${root}.getByLabel(${quote(at.text)}${exact})`;
    case 'testid': return `${root}.getByTestId(${quote(at.id)})`;
    case 'text': return `${root}.getByText(${quote(at.text)}${exact})`;
    default: return `${root}.locator(${quote(at.css)})${at.nth === undefined ? '' : `.nth(${at.nth})`}`;
  }
}

const named = (at) => {
  if (!at) return 'an element';
  if (at.by === 'role') return `${at.role} “${oneLine(at.name)}”`;
  return at.by === 'css' ? at.css : `“${oneLine(at.text ?? at.id)}”`;
};

const envName = (at) => {
  const word = oneLine(at?.name ?? at?.text ?? at?.id).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return `TEST_${word || 'SECRET'}`;
};
const valueOf = (step, value) => (step.secret ? `process.env.${envName(step.at)}!` : quote(value ?? ''));

const KEYS = {
  enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'Backspace', delete: 'Delete',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', pageup: 'PageUp', pagedown: 'PageDown',
  home: 'Home', end: 'End', space: 'Space', ctrl: 'Control', control: 'Control', cmd: 'Meta', meta: 'Meta', alt: 'Alt', shift: 'Shift',
};
const chord = (key) => String(key).split('+').map((k) => KEYS[k.toLowerCase()] || k).join('+');

const MODIFIERS = { shift: 'Shift', ctrl: 'Control', alt: 'Alt', meta: 'Meta' };
function clickOptions({ button, clickCount, modifiers }) {
  const out = [];
  if (button && button !== 'left') out.push(`button: ${quote(button)}`);
  if (clickCount > 1) out.push(`clickCount: ${clickCount}`);
  if (modifiers?.length) out.push(`modifiers: [${modifiers.map((m) => quote(MODIFIERS[m] || m)).join(', ')}]`);
  return out.length ? `{ ${out.join(', ')} }` : '';
}

const NO_LOCATOR = 'no locator that would last was found for it';
const on = (label, act) => (s) => (s.at ? { label: `${label} ${named(s.at)}`, code: () => `await ${locator(s.at)}.${act(s)};` } : { label: `${label} an element`, why: NO_LOCATOR });
const always = (label, code) => () => ({ label, code: () => code });

/* What each recorded tool becomes: its row in the preview, and either the
   line of code or why it has none. */
const STEPS = {
  navigate: (s) => ({ label: `Open ${s.args.url}`, code: (url) => `await page.goto(${quote(url(s.args.url))});` }),
  back: always('Go back', 'await page.goBack();'),
  forward: always('Go forward', 'await page.goForward();'),
  reload: always('Reload', 'await page.reload();'),
  click: (s) => (!s.at && !s.args.target ? { label: 'Click a point on the page', why: 'a point depends on the size of the window' } : on('Click', () => `click(${clickOptions(s.args)})`)(s)),
  hover: on('Hover over', () => 'hover()'),
  fill: on('Fill', (s) => `fill(${valueOf(s, s.args.value)})`),
  select: on('Select in', (s) => `selectOption(${quote(s.args.value)})`),
  scrollTo: on('Scroll to', () => 'scrollIntoViewIfNeeded()'),
  type: (s) => (s.args.target ? on('Type into', () => `pressSequentially(${valueOf(s, s.args.text)})`)(s)
    : { label: 'Type', code: () => `await page.keyboard.type(${valueOf(s, s.args.text)});` }),
  press: (s) => ({ label: `Press ${s.args.key}`, code: () => `await page.keyboard.press(${quote(chord(s.args.key))});` }),
  scroll: (s) => ({ label: 'Scroll the page', code: () => `await page.mouse.wheel(${Number(s.args.dx) || 0}, ${Number(s.args.dy ?? 400) || 0});` }),
  drag: (s) => (s.at && s.to ? { label: `Drag ${named(s.at)} to ${named(s.to)}`, code: () => `await ${locator(s.at)}.dragTo(${locator(s.to)});` }
    : { label: 'Drag', why: 'one end of it is a point, or has no locator that would last' }),
  waitFor: (s) => {
    if (s.args.selector) return { label: `Expect ${s.args.selector}`, code: () => `await expect(page.locator(${quote(s.args.selector)}).first()).toBeVisible();` };
    if (s.args.ms) return { label: `Wait ${s.args.ms} ms`, why: 'Playwright waits for each element by itself' };
    return { label: 'Wait for the network', code: () => "await page.waitForLoadState('networkidle');" };
  },
  setViewport: (s) => (s.args.width > 0 && s.args.height > 0
    ? { label: `Set the page to ${s.args.width}×${s.args.height}`, code: () => `await page.setViewportSize({ width: ${Number(s.args.width)}, height: ${Number(s.args.height)} });` }
    : { label: 'Emulate a device', why: 'set the device in the Playwright config' }),
  upload: () => ({ label: 'Add files', why: 'the files are on this computer only' }),
  evaluate: () => ({ label: 'Run a script', why: 'a script the agent ran is not something a person does' }),
};

/** The rows a person picks from: { id, kind: 'step' | 'check' | 'skip', label, why?, on } with `on` its first state. */
function rowsOf(steps) {
  const rows = [];
  steps.forEach((step, i) => {
    if (step.tool === 'read') {
      (step.checks || []).forEach((at, k) => rows.push({ id: `${i}.${k}`, kind: 'check', label: `Expect ${named(at)}`, on: false, step, code: () => `await expect(${locator(at)}).toBeVisible();` }));
      return;
    }
    const made = STEPS[step.tool]?.(step);
    if (made) rows.push({ id: String(i), kind: made.code ? 'step' : 'skip', on: !!made.code, step, ...made });
  });
  return rows;
}

const originOf = (url) => { try { return new URL(url); } catch { return null; } };

/** The spec for the rows whose ids are in `picked`. Rows that cannot be steps are named in it as comments. */
function specOf(rows, { title = '', picked = new Set(rows.filter((r) => r.on).map((r) => r.id)) } = {}) {
  const kept = rows.filter((r) => r.kind === 'skip' || picked.has(r.id));
  const runs = kept.filter((r) => r.code);
  const first = runs[0]?.step;
  // A chat can act on a page that was already open, which a test has to open.
  const start = first && first.tool !== 'navigate' && first.page ? first.page : null;
  const opened = [start, ...runs.filter((r) => r.step.tool === 'navigate').map((r) => r.step.args.url)].filter(Boolean).map(originOf);
  const base = opened.find((u) => u && LOCAL.test(u.hostname))?.origin;
  const url = (to) => {
    const u = originOf(to);
    return base && u?.origin === base ? `${u.pathname}${u.search}${u.hash}` : to;
  };
  const lines = kept.map((r) => (r.code ? r.code(url) : `// Left out: ${oneLine(r.label)} (${r.why}).`));
  if (start) lines.unshift(`await page.goto(${quote(url(start))});`);
  return [
    "import { test, expect } from '@playwright/test';",
    '',
    ...(base ? [`test.use({ baseURL: process.env.BASE_URL ?? ${quote(base)} });`, ''] : []),
    `test(${quote(oneLine(title) || 'browser check')}, async ({ page }) => {`,
    ...lines.map((l) => `  ${l}`),
    '});',
    '',
  ].join('\n');
}

const specName = (title) => {
  const slug = String(title || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return `tests/${slug || 'browser-check'}.spec.ts`;
};

module.exports = { rowsOf, specOf, specName };
