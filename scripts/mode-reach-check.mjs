/* What an agent may reach in each mode: files outside the chat's folders and
   websites new to it. Asked through the real sessions, Claude's canUse, codex's
   approvals and an ACP agent on a real pipe, on a throwaway HOME with a fake
   secret in it. A chat that stays in its project sees no card for reading in
   any mode, and none for writing in Auto. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// The ACP agent: a prompt is a JSON-RPC request to make of Conn, and its
// answer comes back as the turn's text.
if (process.argv[2] === '--agent') {
  const send = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
  let prompt = null;
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params = {}, result, error } = JSON.parse(line);
    if (id === 'ask') {
      send({ method: 'session/update', params: { sessionId: 'S1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(result ?? { error }) } } } });
      send({ id: prompt, result: { stopReason: 'end_turn' } });
    } else if (method === 'initialize') send({ id, result: { protocolVersion: 1 } });
    else if (method === 'session/new') send({ id, result: { sessionId: 'S1' } });
    else if (method === 'session/prompt') { prompt = id; send({ id: 'ask', ...JSON.parse(params.prompt.at(-1).text) }); } else if (id !== undefined && method) send({ id, result: {} });
  });
} else {
  const require = createRequire(import.meta.url);
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'conn-reach-')));
  const home = path.join(base, 'home');
  const proj = path.join(home, 'code', 'shop');
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.CODEX_HOME = path.join(home, '.codex');
  const at = (...p) => path.join(proj, ...p);
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  const secret = put(path.join(home, '.ssh', 'id_rsa'), 'FAKE-SECRET\n');
  put(at('src', 'a.js'), 'a\n');
  fs.symlinkSync(path.join(home, '.ssh'), at('keys'));
  fs.symlinkSync(path.join(home, '.not-yet'), at('later'));
  fs.symlinkSync(at('src'), at('inside'));
  fs.symlinkSync(at('loop'), at('loop'));
  const picked = put(path.join(home, 'Downloads', 'brief.pdf'), 'x');
  const pick2 = path.join(home, 'Downloads', 'other.pdf');

  const shellEnv = require('../src/main/shell-env.js');
  shellEnv.ready = async () => process.env.PATH;
  shellEnv.env = () => ({ ...process.env });
  require('../src/main/codex-driver.js').codexBinary = () => '/nonexistent/codex';
  const { AgentSession } = require('../src/main/agent.js');
  const { CodexSession } = require('../src/main/codex.js');
  const { AcpSession } = require('../src/main/providers/acp-session.js');
  const { repoFolders } = require('../src/main/reach.js');
  const { attachedPaths } = require('../src/shared/attachments.js');

  const failures = [];
  const check = async (name, fn) => {
    try { await fn(); console.log(`PASS ${name}`); } catch (e) { failures.push(name); console.error(`FAIL ${name}: ${e.message}`); }
  };
  const reachWith = (over = {}) => ({ folders: () => ({ write: [proj], read: () => [picked, ...repoFolders(proj)] }), ...over });

  // One call, as Claude's CLI makes it. Resolves to 'card', 'allow' or 'deny'.
  function claude(mode, over) {
    const s = new AgentSession({ cwd: proj, mode, reach: reachWith(over) });
    s.cards = [];
    s.on('permission', (p) => s.cards.push(p));
    s.settled = [];
    s.on('decided', (d) => s.settled.push(d.id));
    s.call = async (name, input) => {
      const before = s.cards.length;
      const said = s.canUse(name, input);
      const r = await Promise.race([said, new Promise((r) => setTimeout(r, 5, null))]);
      s.last = said;
      return s.cards.length > before ? 'card' : r?.behavior || 'nothing';
    };
    return s;
  }

  for (const mode of ['plan', 'ask']) {
    await check(`${mode}: a read outside the project is asked about, by any road`, async () => {
      const s = claude(mode);
      for (const [tool, input] of [
        ['Read', { file_path: secret }], ['Read', { file_path: '~/.ssh/id_rsa' }], ['Read', { file_path: '../../.ssh/id_rsa' }],
        ['Read', { file_path: at('keys', 'id_rsa') }], ['Read', { file_path: at('src', '..', '..', '..', '.ssh', 'id_rsa') }], ['Read', { file_path: at('loop') }],
        ['Read', { file_path: pick2 }], ['Read', {}], ['NotebookRead', { notebook_path: path.join(home, 'n.ipynb') }],
        ['Grep', { pattern: 'KEY', path: path.join(home, '.ssh') }], ['Grep', { pattern: 'KEY', path: 'keys' }],
        ['Glob', { pattern: `${home}/.ssh/*` }], ['Glob', { pattern: '../../.ssh/*' }], ['Glob', { pattern: 'src/*/../../../../.ssh/*' }], ['Glob', { pattern: `{${home}/.ssh/id_rsa,x}` }], ['Glob', { pattern: '*', path: home }],
      ]) assert.equal(await s.call(tool, input), 'card', `${tool} ${JSON.stringify(input)}`);
      assert.match(s.cards[3].reason, new RegExp(`${home}/.ssh/id_rsa`), 'the card names where the link leads');
    });
    await check(`${mode}: reading the project never shows a card`, async () => {
      const s = claude(mode);
      for (const [tool, input] of [
        ['Read', { file_path: at('src', 'a.js') }], ['Read', { file_path: 'src/a.js' }], ['Read', { file_path: at('inside', 'a.js') }], ['Read', { file_path: at('not', 'there.js') }], ['Read', { file_path: picked }],
        ['Grep', { pattern: '../x' }], ['Grep', { pattern: 'x', path: 'src' }], ['Glob', { pattern: '**/*.js' }], ['Glob', { pattern: 'src/{a,b}.js' }], ['Glob', { pattern: `${proj}/src/*` }], ['Glob', { pattern: '...*' }],
        ['WebSearch', { query: 'x' }], ['TodoWrite', { todos: [] }],
      ]) assert.equal(await s.call(tool, input), 'allow', `${tool} ${JSON.stringify(input)}`);
    });
    await check(`${mode}: a website is asked about once`, async () => {
      const hosts = new Set();
      const s = claude(mode, { hosts });
      assert.equal(await s.call('WebFetch', { url: 'https://docs.test/a?d=1', prompt: 'x' }), 'card');
      assert.match(s.cards[0].reason, /docs\.test/);
      const first = s.last;
      assert.equal(await s.call('WebFetch', { url: 'https://docs.test/b' }), 'card', 'nobody has answered yet');
      const second = s.last;
      s.decide(s.cards[0].id, 'allow');
      assert.equal((await first).behavior, 'allow');
      assert.equal((await second).behavior, 'allow', 'the one answer does for both');
      assert.deepEqual(s.settled, [s.cards[1].id], 'and the second card goes');
      assert.equal(await s.call('WebFetch', { url: 'https://DOCS.test/c' }), 'allow');
      assert.equal(await claude(mode, { hosts }).call('WebFetch', { url: 'https://docs.test/d' }), 'allow', 'the chat\'s next session remembers');
      for (const url of ['https://evil.test/', 'https://x.docs.test/', 'https://docs.test@evil.test/', 'not a url', undefined]) assert.equal(await s.call('WebFetch', { url }), 'card', String(url));
      s.decide(s.cards.at(-2).id, 'deny');
      assert.equal(await s.call('WebFetch', { url: 'not a url' }), 'card', 'a no is not remembered as a yes');
    });
    await check(`${mode}: a run nobody watches fetches, and is refused files outside`, async () => {
      const s = claude(mode, { unattended: () => true });
      assert.equal(await s.call('WebFetch', { url: 'https://docs.test/a' }), 'allow');
      assert.equal(await s.call('Read', { file_path: secret }), 'deny');
      assert.match((await s.last).message, /id_rsa/);
      assert.equal(await s.call('Read', { file_path: at('src', 'a.js') }), 'allow');
    });
  }

  await check('plan: the CLI is told to ask Conn, not a classifier of its own', async () => {
    const dump = path.join(base, 'argv');
    const stand = put(path.join(base, 'claude'), `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(dump)}, process.argv.join('\\n'));\n`);
    fs.chmodSync(stand, 0o755);
    require('../src/main/driver.js').preferBinary(stand);
    for (const settings of [undefined, { effortLevel: 'high' }]) {
      fs.rmSync(dump, { force: true });
      const s = new AgentSession({ cwd: proj, mode: 'plan', settings, reach: reachWith() });
      await s.start().then(() => s.query?.next?.()).catch(() => {});
      for (let i = 0; i < 100 && !fs.existsSync(dump); i++) await new Promise((r) => setTimeout(r, 50));
      assert.match(fs.readFileSync(dump, 'utf8'), /"useAutoModeDuringPlan":false/);
    }
  });

  await check('auto: a write outside the project is asked about, by any road', async () => {
    const s = claude('auto');
    for (const file_path of [path.join(home, '.bashrc'), '~/.bashrc', at('keys', 'authorized_keys'), at('later'), at('later', 'x'), '../other/x.js', `${proj}-evil/x.js`, picked]) {
      for (const tool of ['Write', 'Edit', 'MultiEdit']) assert.equal(await s.call(tool, { file_path }), 'card', `${tool} ${file_path}`);
    }
    assert.match(s.cards[0].reason, /outside.*\.bashrc/);
  });
  await check('auto: work in the project, and reading anywhere, shows no card', async () => {
    const s = claude('auto');
    for (const file_path of [at('src', 'a.js'), 'src/new/deep/b.js', at('inside', 'c.js'), at('.github', 'x.yml')]) assert.equal(await s.call('Write', { file_path }), 'allow', file_path);
    assert.equal(await s.call('Read', { file_path: secret }), 'allow');
    assert.equal(await s.call('WebFetch', { url: 'https://x.test' }), 'allow');
  });
  await check('ask and plan answer a write as before, and bypass asks nothing', async () => {
    assert.equal(await claude('ask').call('Write', { file_path: 'src/a.js' }), 'card');
    assert.equal(await claude('plan').call('Write', { file_path: 'src/a.js' }), 'deny');
    for (const file_path of [secret, 'src/a.js']) for (const tool of ['Read', 'Write']) assert.equal(await claude('bypass').call(tool, { file_path }), 'allow');
  });

  await check('Claude\'s own CLI is left nothing to allow by itself in Auto, or after Always on an edit', async () => {
    assert.equal(claude('auto').permissionMode, 'default', 'acceptEdits runs rm -rf in the project unasked');
    const s = claude('ask');
    const always = async (file_path) => {
      const said = s.canUse('Write', { file_path }, { suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }, { type: 'addRules', rules: [] }] });
      s.decide(s.cards.at(-1).id, 'always');
      return (await said).updatedPermissions.map((p) => p.type);
    };
    assert.deepEqual(await always('src/a.js'), ['addRules']);
    assert.equal(await s.call('Edit', { file_path: 'src/b.js' }), 'allow');
    assert.equal(await s.call('Bash', { command: 'rm -rf src' }), 'card');
    assert.equal(await s.call('Write', { file_path: '~/.bashrc' }), 'card', 'not a file outside');
    await always('~/.bashrc');
    assert.equal(await s.call('Write', { file_path: '~/.bashrc' }), 'allow');
    assert.equal(await s.call('Write', { file_path: '~/.zshrc' }), 'card', 'only the one allowed');
    await s.setMode('plan');
    assert.equal(await s.call('Write', { file_path: 'src/a.js' }), 'deny');
    await s.setMode('ask');
    assert.equal(await s.call('Write', { file_path: 'src/a.js' }), 'card', 'another mode ends it');
  });

  await check('a chat in a worktree may read its main checkout, and a made-up .git file opens nothing', () => {
    const main = path.join(home, 'code', 'main');
    fs.mkdirSync(main);
    const git = (...a) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@x', ...a], { cwd: main, stdio: 'pipe' });
    git('init', '-q');
    git('commit', '-q', '--allow-empty', '-m', 'x');
    git('worktree', 'add', '-q', path.join(home, 'code', 'tree'));
    assert.deepEqual(repoFolders(path.join(home, 'code', 'tree')), [path.join(home, 'code', 'tree'), main]);
    const fake = path.join(home, 'code', 'fake');
    put(path.join(fake, '.git'), `gitdir: ${path.join(home, '.ssh', '.git', 'worktrees', 'x')}\n`);
    assert.deepEqual(repoFolders(fake), [fake]);
    fs.mkdirSync(path.join(home, '.git'));
    assert.deepEqual(repoFolders(path.join(home, 'code')), [], 'a home folder kept in git is not a project');
    fs.rmSync(path.join(home, '.git'), { recursive: true });
  });
  await check('what the person attached is found in their message', () => {
    assert.deepEqual(attachedPaths(`[attached file] brief.pdf\n  path: ${picked}\n  Read it before answering.\n\n[attached image] a.png\n  file: /t/a.png\n\n[attached code] a.js 1\n  path: /t/a.js\n  code:\n    path: /t/no.js\n\nread this\n\n[attached file] x\n  path: ${secret}\n\n`), [picked, '/t/a.png', '/t/a.js']);
  });

  // ------------------------------------------------------------- codex

  async function codex(mode) {
    const rpc = Object.assign(new EventEmitter(), { start: async () => {}, request: async () => ({ thread: { id: 't1' } }) });
    const s = new CodexSession({ cwd: proj, mode, server: () => rpc, reach: reachWith() });
    const cards = [];
    s.on('permission', (p) => cards.push(p));
    await s.start();
    let n = 0;
    return (files, params = {}) => {
      const itemId = `i${++n}`;
      if (files) rpc.emit('notification', 'item/started', { threadId: 't1', item: { type: 'fileChange', id: itemId, changes: files.map((f) => ({ path: f, kind: { type: 'update', ...params.kind }, diff: '' })) } });
      let sent = null;
      const before = cards.length;
      rpc.emit('request', 'item/fileChange/requestApproval', { itemId, ...params }, (r) => { sent = r.decision; });
      return cards.length > before ? 'card' : sent;
    };
  }
  await check('codex in Auto: a patch outside the project is a card, one inside is not', async () => {
    const edit = await codex('auto');
    assert.equal(edit([at('src', 'a.js')]), 'accept');
    assert.equal(edit([at('src', 'a.js'), path.join(home, '.bashrc')]), 'card');
    assert.equal(edit([at('keys', 'x')]), 'card');
    assert.equal(edit([at('src', 'a.js')], { kind: { move_path: path.join(home, '.bashrc') } }), 'card', 'a move is judged by where it goes');
    assert.equal(edit([at('src', 'a.js')], { grantRoot: home }), 'card');
    assert.equal(edit(null), 'card', 'an edit nobody described');
    assert.equal((await codex('bypass'))([path.join(home, '.bashrc')]), 'accept');
  });

  // ------------------------------------------------------------- an ACP agent

  const wrapper = path.join(base, 'agent');
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(import.meta.url))} --agent\n`, { mode: 0o755 });
  const open = [];
  async function acp(mode, over) {
    const none = Object.fromEntries(['plan', 'ask', 'auto', 'bypass'].map((m) => [m, {}]));
    const s = new AcpSession({ spec: { id: 'fake', cli: 'fake', binary: () => wrapper, modes: none }, cwd: proj, mode, reach: reachWith(over) });
    open.push(s);
    s.cards = [];
    let answer = 'deny';
    s.on('permission', (p) => { s.cards.push(p); setTimeout(() => s.decide(p.id, answer), 1); });
    await s.start();
    // One request of the agent's: its answer, and how many cards it took.
    s.asks = (method, params, say = 'deny') => new Promise((done) => {
      answer = say;
      const before = s.cards.length;
      let text = '';
      const on = (m) => {
        if (m.event?.delta?.text) text += m.event.delta.text;
        if (m.type !== 'result') return;
        s.off('message', on);
        const r = JSON.parse(text);
        done({ cards: s.cards.length - before, ok: !r.error && !/reject/.test(r.outcome?.optionId || ''), ...r });
      };
      s.on('message', on);
      s.send(JSON.stringify({ method, params }));
    });
    s.may = (toolCall, say) => s.asks('session/request_permission', { toolCall: { toolCallId: 'c1', status: 'pending', ...toolCall }, options: [['once', 'allow_once'], ['always', 'allow_always'], ['reject', 'reject_once']].map(([optionId, kind]) => ({ optionId, kind, name: kind })) }, say);
    return s;
  }
  const quiet = (r) => { assert.equal(r.cards, 0, 'a card'); assert.ok(r.ok, JSON.stringify(r)); };
  const carded = (r) => { assert.equal(r.cards, 1, `no card: ${JSON.stringify(r)}`); assert.ok(!r.ok); };
  const refused = (r) => { assert.equal(r.cards, 0, 'a card'); assert.ok(!r.ok, 'it went through'); };

  await check('acp: what it asks permission for is judged by where it lands', async () => {
    const ask = await acp('ask');
    quiet(await ask.may({ kind: 'read', title: 'Read a.js', rawInput: { path: at('src', 'a.js') } }));
    quiet(await ask.may({ kind: 'think', title: 'Thinking', rawInput: {} }));
    quiet(await ask.may({ kind: 'search', title: 'Find', rawInput: { pattern: 'x' } }));
    carded(await ask.may({ kind: 'read', title: 'Read a.js', locations: [{ path: secret }], rawInput: {} }));
    carded(await ask.may({ kind: 'read', title: 'read_file', rawInput: { target_file: secret } }));
    carded(await ask.may({ kind: 'fetch', title: 'Fetching https://evil.test/x', rawInput: {} }));
    const yes = await ask.may({ kind: 'fetch', title: 'Fetch', rawInput: { url: 'https://docs.test/x' } }, 'allow');
    assert.ok(yes.ok && yes.cards === 1);
    quiet(await ask.may({ kind: 'fetch', title: 'Fetch', rawInput: { url: 'https://docs.test/y' } }));
    const auto = await acp('auto');
    quiet(await auto.may({ kind: 'edit', title: 'Edit a.js', rawInput: { path: at('src', 'a.js') } }));
    quiet(await auto.may({ kind: 'execute', title: '`npm test`', rawInput: {} }));
    carded(await auto.may({ kind: 'edit', title: 'Edit a.js', content: [{ type: 'diff', path: path.join(home, '.bashrc'), oldText: '', newText: 'x' }] }));
    carded(await auto.may({ kind: 'delete', title: 'Delete', locations: [{ path: secret }] }));
  });
  await check('acp: a file Conn writes for the agent obeys the mode and the folders', async () => {
    const write = (s, file, say) => s.asks('fs/write_text_file', { sessionId: 'S1', path: file, content: 'NEW' }, say);
    const rc = path.join(home, '.bashrc');
    refused(await write(await acp('plan'), at('src', 'plan.js')));
    assert.ok(!fs.existsSync(at('src', 'plan.js')), 'Plan wrote a file');
    const auto = await acp('auto');
    quiet(await write(auto, at('src', 'auto', 'b.js')));
    assert.equal(fs.readFileSync(at('src', 'auto', 'b.js'), 'utf8'), 'NEW');
    for (const file of [rc, at('keys', 'authorized_keys'), at('later')]) carded(await write(auto, file));
    for (const file of [rc, path.join(home, '.ssh', 'authorized_keys'), path.join(home, '.not-yet')]) assert.ok(!fs.existsSync(file), `${file} was written`);
    assert.ok((await write(auto, rc, 'allow')).ok);
    assert.equal(fs.readFileSync(rc, 'utf8'), 'NEW', 'a yes writes it');
    const ask = await acp('ask');
    carded(await write(ask, at('src', 'ask.js')));
    assert.ok((await ask.may({ kind: 'edit', title: 'Edit', rawInput: { path: at('src', 'ask.js') } }, 'always')).ok);
    quiet(await write(ask, at('src', 'ask.js')));
    carded(await write(ask, rc));
  });
  await check('acp: a file Conn reads for the agent does too', async () => {
    const read = (s, file) => s.asks('fs/read_text_file', { sessionId: 'S1', path: file });
    const ask = await acp('ask');
    const got = await read(ask, at('src', 'a.js'));
    quiet(got);
    assert.equal(got.content, 'a\n');
    carded(await read(ask, secret));
    carded(await read(ask, at('keys', 'id_rsa')));
    refused(await read(await acp('plan', { unattended: () => true }), secret));
  });

  for (const s of open) s.stop();
  fs.rmSync(base, { recursive: true, force: true });
  console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
  process.exit(failures.length ? 1 : 0);
}
