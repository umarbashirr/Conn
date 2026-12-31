'use strict';
/* The browser steps each session took, kept so a check can be saved as a
   Playwright test (shared/playwright-spec.js). They are Conn's own file
   rather than part of a tool's result: the transcript is what the model
   reads, and a locator in it would cost tokens on every later turn. */
const fs = require('fs');
const path = require('path');
const { normalizeUrl } = require('./url');

const KEEP = 500;
const ACTS = new Set(['navigate', 'back', 'forward', 'reload', 'click', 'hover', 'fill', 'select', 'type', 'press', 'scroll', 'scrollTo', 'drag', 'upload', 'waitFor', 'setViewport', 'evaluate']);
// A look at the page after an action. What it found new can be a check.
const LOOKS = new Set(['text', 'snapshot', 'find']);

// What the test needs of a step's arguments. The rest, such as a script's
// code or the paths of files, stays out of the log.
const ARGS = ['url', 'target', 'button', 'clickCount', 'modifiers', 'value', 'text', 'key', 'dx', 'dy', 'selector', 'ms', 'width', 'height'];

const targetOf = (a) => a.target ?? a.ref ?? a.selector;

/* Asked before the tool runs, since a click can take its element away. The
   page not answering loses the step's locator and never the step. */
async function before(pane, tool, args = {}) {
  if (LOOKS.has(tool)) return { tool: 'read', args: {} };
  if (!ACTS.has(tool)) return null;
  const page = pane.state().url;
  const step = { tool, args: Object.fromEntries(ARGS.filter((k) => args[k] !== undefined).map((k) => [k, args[k]])), page };
  if (tool === 'navigate') {
    try { step.args.url = normalizeUrl(args.url, { engine: pane.searchEngine() }); } catch { return null; }
  }
  // Waiting is not an action: what turns up while it does came of the one before.
  if (tool === 'waitFor') return step;
  const target = tool === 'drag' ? args.from : targetOf(args);
  if (target !== undefined && tool !== 'drag') step.args.target = target;
  const seen = await pane.locate(typeof target === 'string' ? target : null, tool === 'click').catch(() => null);
  if (seen?.at) step.at = seen.at;
  if (tool === 'drag' && typeof args.to === 'string') step.to = (await pane.locate(args.to).catch(() => null))?.at;
  if (tool === 'fill') step.args.value = args.value ?? args.text ?? '';
  if (seen?.secret && (tool === 'fill' || tool === 'type')) {
    step.secret = true;
    delete step.args.value;
    delete step.args.text;
  }
  return step;
}

async function after(pane, step) {
  if (step.tool !== 'read') return step;
  const checks = await pane.fresh().catch(() => []);
  return checks.length ? { ...step, checks } : null;
}

function createStepLog(dir) {
  const folder = path.join(dir, 'browser-steps');
  const fileOf = (session) => path.join(folder, `${encodeURIComponent(session)}.jsonl`);

  function append(session, step) {
    try {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      fs.appendFileSync(fileOf(session), `${JSON.stringify(step)}\n`, { mode: 0o600 });
    } catch { /* a full disk must not fail the agent's step */ }
  }

  function read(sessions) {
    const out = [];
    for (const session of sessions) {
      let text;
      try { text = fs.readFileSync(fileOf(session), 'utf8'); } catch { continue; }
      for (const line of text.split('\n')) {
        try { if (line) out.push(JSON.parse(line)); } catch { /* a line cut short by a crash */ }
      }
    }
    return out.slice(-KEEP);
  }

  // A chat rewound to an earlier message goes on as a new session.
  function copy(from, to) { try { fs.copyFileSync(fileOf(from), fileOf(to)); } catch { /* it had no steps */ } }
  function forget(session) { fs.rmSync(fileOf(session), { force: true }); }

  return { append, read, copy, forget };
}

module.exports = { createStepLog, before, after };
