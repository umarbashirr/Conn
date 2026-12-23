/* The chat while an agent works, in the real window on a hidden screen: one
   moving line at the foot says what is happening now, finished work is one
   quiet line, every row starts on the answer's left edge, a card waiting on
   you is said once and in plain words, code is not wrapped, and the message box
   empties again. Run: node scripts/chat-live-repro.mjs [--shots <folder>] */
import path from 'node:path';
import { boot, click, evaluate, key, perm, say, shot, stop, type } from '../.claude/skills/verify/drive.mjs';

const J = JSON.stringify;
const at = process.argv.indexOf('--shots');
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
const failures = [];
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`); if (!ok) failures.push(name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const s = await boot({});
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await stop(s); process.exit(1); });
const js = (code) => evaluate(s, code);
const emit = (...list) => evaluate(s, `${J(list)}.forEach((m) => globalThis.__agent.emit('message', m))`, { main: true });
const ask = (p) => evaluate(s, `globalThis.__agent.emit('permission', ${J(p)})`, { main: true });
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; let got; while (Date.now() < end && !(got = await fn())) await sleep(60); return got; };
const snap = async (name, opts) => { if (!shots) return; await sleep(400); await shot(s, path.join(shots, `${name}.png`), opts || {}); };

const A = (...content) => ({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content } });
const call = (id, name, input) => A({ type: 'tool_use', id, name, input });
const done = (id, content, is_error) => ({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });
const stream = (event) => ({ type: 'stream_event', event });
const RESULT = { type: 'result', subtype: 'success', duration_ms: 74000, usage: { input_tokens: 22000, output_tokens: 1400 }, total_cost_usd: 0.12 };

const live = () => js(`document.querySelector('[data-live-line]')?.innerText.replace(/\\s+/g, ' ').trim() || ''`);
const fold = () => js(`document.querySelector('[data-fold-line]')?.innerText.replace(/\\s+/g, ' ').trim() || ''`);
const log = () => js(`document.querySelector('[role=log]').innerText`);

try {
  await say(s, 'I will look at the cart code first, then fix the total.', { open: true, prompt: 'The coupon applies twice when I click fast. Can you find out why and fix it?' });
  check('a pause reads as thinking', /^Thinking/.test(await until(live) || ''), await live());

  await emit(stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }), stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Two clicks both see the old total.' } }));
  await sleep(700);
  check('live thinking is present tense and moving', /^Thinking/.test(await live()) && !/Thought it through/.test(await log()), await log());
  check('it moves', await js(`document.querySelector('[data-live-line]').getAnimations({ subtree: true }).length`) > 0, 'nothing is animating');
  await snap('1-thinking');
  await emit(stream({ type: 'content_block_stop', index: 0 }));

  await emit(call('r1', 'Read', { file_path: `${s.project}/index.html` }), done('r1', '<h1>Your cart</h1>'), call('b1', 'Bash', { command: 'npm test' }));
  check('the live line names the step', !!(await until(async () => /^Running npm test/.test(await live()))), await live());
  check('the summary counts only what is finished', await fold() === 'Read 1 file', await fold());
  await emit(done('b1', 'FAIL cart.test.js\n  expected 36, got 32', true),
    call('e1', 'Edit', { file_path: `${s.project}/index.html`, old_string: 'const total = price;', new_string: 'if (busy) return;\nconst total = price;' }), done('e1', 'ok'),
    call('td', 'TodoWrite', { todos: [{ content: 'Find the cause', status: 'completed', activeForm: 'Finding the cause' }, { content: 'Block the second click', status: 'in_progress', activeForm: 'Blocking the second click' }, { content: 'Run the tests', status: 'pending', activeForm: 'Running the tests' }] }), done('td', 'ok'),
    call('ag', 'Agent', { description: 'Check the checkout page too', prompt: 'Look for the same bug', subagent_type: 'Explore' }));
  await until(async () => /1 failed/.test(await fold()));
  check('one live line at a time', await js(`document.querySelectorAll('[data-live-line]').length`) <= 1, 'more than one');
  check('the plan is its header while the panel shows it', /1 of 3 done · Blocking the second click/.test(await js(`document.querySelector('[data-plan-row]').innerText.replace(/\\s+/g, ' ')`)) && !await js(`!!document.querySelector('[data-plan-row] li')`), await js(`document.querySelector('[data-plan-row]').innerText`));
  await snap('2-working');

  await perm(s, { id: 'p1', tool: 'Bash', input: { command: 'git commit -am "Fix double coupon"' } });
  await until(() => js(`!!document.querySelector('[data-perm-card]')`));
  const said = (await log()).split('git commit -am').length - 1;
  check('a waiting command is said once', said === 1, `${said} times`);
  check('and asked in plain words', /Run a command\?/.test(await log()) && !/Allow Bash/.test(await log()), await log());
  check('the live line steps aside for the card', await live() === '', await live());
  await snap('3-permission');
  await click(s, 'Allow');
  await until(() => js(`!document.querySelector('[data-perm-card]')`));
  await perm(s, { id: 'p2', tool: 'Edit', input: { file_path: `${s.project}/app.js`, old_string: 'three', new_string: 'four' } });
  const edit = await until(() => js(`document.querySelector('[data-perm-card]')?.innerText`));
  check('a waiting edit shows its change in the card', /Edit app\.js\?/.test(edit) && /three/.test(edit) && /four/.test(edit), edit);
  await click(s, 'Allow');
  await until(() => js(`!document.querySelector('[data-perm-card]')`));

  const questions = [{ question: 'What should people see on the second click?', header: 'Message', multiSelect: false, options: [{ label: 'Already applied', description: 'Short and plain' }, { label: 'Nothing', description: 'Ignore the click' }] }];
  await emit(call('q', 'AskUserQuestion', { questions }));
  await ask({ id: 'p3', tool: 'AskUserQuestion', forId: 'q', agent: null, input: { questions } });
  await until(() => js(`!!document.querySelector('[data-perm-card="p3"]')`));
  check('a question has no row with its internal name', !/AskUserQuestion/.test(await log()), await log());
  await snap('4-question');
  await click(s, 'Skip');
  await emit(done('q', 'dismissed', true));
  check('a skipped question says so', !!(await until(async () => /You skipped the question/.test(await log()))), await log());

  await emit(done('ag', 'No other place has the bug.'), A({ type: 'text', text: `Fixed. The second click is now ignored until the first one finishes.\n\n## What was wrong\n\nThe button read the **total** too early, so two quick clicks both took $4.00 off. See \`index.html\`.\n\n1. The first click locks the button\n2. The reply unlocks it\n\n\`\`\`js\nif (busy) return;\nconst total = cart.items.filter((it) => it.id !== code).reduce((sum, it) => sum + it.price * it.count, 0) - discountFor(code, cart.customer);\n\`\`\`\n\n| Clicks | Before | After |\n|---|---|---|\n| 1 | $36 | $36 |\n| 2 | $32 | $36 |` }), RESULT);
  await until(async () => /Done in|done in/.test(await log()));
  check('how long it took, in words', /done in 1m 14s/i.test(await log()), await log());
  check('nothing moves once it is done', await live() === '', await live());
  await sleep(700);
  const code = await js(`(() => { const b = document.querySelector('[data-streamdown=code-block-body]'); const line = b.querySelectorAll('code > span')[1]; return { scrolls: b.scrollWidth > b.clientWidth, line: line.getBoundingClientRect().height, one: b.querySelector('code > span').getBoundingClientRect().height, top: line.closest('pre').getBoundingClientRect().top - b.getBoundingClientRect().top }; })()`);
  check('a long line of code scrolls and does not wrap', code.scrolls && Math.abs(code.line - code.one) < 2, J(code));
  check('no empty strip over code', code.top < 20, J(code));
  const grid = await js(`(() => { const w = document.querySelector('[data-streamdown=table-wrapper]'); return w.querySelector('table').getBoundingClientRect().top - w.getBoundingClientRect().top; })()`);
  check('no empty strip over a table', grid < 4, `${grid}px`);
  await snap('5-answer');

  // Up off the bottom first, or the chat follows its end and the line stays above the view.
  await js(`document.querySelector('[role=log]').dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }))`);
  await js(`document.querySelector('[data-turn]').scrollIntoView({ block: 'start' })`);
  await sleep(300);
  await click(s, 'css=[data-fold-line]');
  await sleep(300);
  const edges = await js(`(() => {
    const col = document.querySelector('[data-turn-head]').getBoundingClientRect().left;
    const marks = [...document.querySelectorAll('[role=log] button.group\\\\/work > svg:first-child, [role=log] [data-subagent] > span:first-child, [role=log] [data-fold-line], [role=log] .is-assistant')];
    return marks.map((e) => Math.round((e.getBoundingClientRect().left - col) * 10) / 10);
  })()`);
  check('every row starts on the answer\'s left edge', edges.length >= 6 && edges.every((x) => Math.abs(x) < 1), J(edges));
  check('a failed command says so in words', /Command failed/.test(await log()) && !/^Bash/m.test(await log()), await log());
  await js(`document.querySelector('[data-fold-line]').scrollIntoView({ block: 'start' })`);
  await snap('6-steps');

  const box = () => js(`(() => { const e = document.querySelector('#composer [contenteditable="true"]'); return { h: Math.round(e.getBoundingClientRect().height), text: e.innerText.replace(/\\n/g, '') }; })()`);
  const empty = await box();
  await js('window.connChat.focusComposer()');
  await type(s, 'some words that wrap '.repeat(8));
  const full = await box();
  await key(s, 'Ctrl+a');
  await key(s, 'Backspace');
  const after = await box();
  check('the message box shrinks back once emptied', full.h > empty.h && after.h === empty.h && !after.text, J({ empty, full, after }));

  await type(s, 'try again');
  await key(s, 'Enter');
  await sleep(200);
  await emit({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['API Error: 500 Internal server error'], duration_ms: 900 });
  const err = await until(() => js(`document.querySelector('[data-turn-error]')?.innerText`));
  check('a failure is said in words, with a way on', /Claude's servers had a problem/.test(err) && /Retry/.test(err), err);
  check('under the agent\'s name', await js(`document.querySelectorAll('[data-turn-head]').length`) === 2, 'no name over the error');
  await snap('7-error');

  check('the window can be dragged only near its edges', !await js(`(() => { document.dispatchEvent(new PointerEvent('pointermove', { clientX: 700, clientY: 500, bubbles: true })); return document.documentElement.hasAttribute('data-window-drag'); })()`), 'still marked over the chat');
} finally {
  await stop(s);
}
console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
process.exit(failures.length ? 1 : 0);
