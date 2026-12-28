// The half of check.ps1 that drives the installed app, over its debug port.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [what, shots = '.'] = process.argv.slice(2);
const home = os.homedir();
const project = path.join(home, 'store-shop');
const second = path.join(home, 'store-second');
const probe = path.join(project, 'probe.ps1');
const out = (name) => path.join(project, `${name}.txt`);
const appData = process.env.APPDATA;
const localData = process.env.LOCALAPPDATA;

if (what === 'seed') {
  for (const dir of [project, second, path.join(home, '.conn')]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(home, '.conn', 'open-projects.json'), JSON.stringify([project]));
  fs.writeFileSync(path.join(home, '.conn', 'settings.json'), JSON.stringify({ onboarding: { done: true, step: 0, version: 1 }, tours: { off: true }, routines: { background: true } }));
  fs.writeFileSync(probe, [
    `New-Item -ItemType Directory -Force "$env:APPDATA\\conn-probe" | Out-Null`,
    `Set-Content "$env:APPDATA\\conn-probe\\a.txt" hi`,
    `New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\\conn-probe" | Out-Null`,
    `Set-Content "$env:LOCALAPPDATA\\conn-probe\\b.txt" hi`,
    `New-Item -Force HKCU:\\Software\\ConnProbe | Out-Null`,
    `(Get-Command conn | Select-Object -Expand Source) *> "${out('which')}"`,
    `conn --help *> "${out('help')}"`,
    `conn open http://localhost:1 *> "${out('open')}"`,
    `conn state *> "${out('state')}"`,
    `Set-Content "${out('shim')}" ("$env:CONN_NODE " + (Test-Path $env:CONN_NODE))`,
    `& $env:CONN_NODE -p "process.version + ' ' + process.argv.length" 'two words' *> "${out('node')}"`,
    `Set-Content "${out('done')}" done`,
  ].join('\r\n'));
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(label, test, ms = 30000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
    const got = await Promise.resolve().then(test).catch(() => null);
    if (got) return got;
  }
  throw new Error(`timed out: ${label}`);
}

let failed = 0;
const say = (ok, line, more = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${line}${more && ` (${more})`}`); if (!ok) failed += 1; };
const read = (file) => { try { return fs.readFileSync(file).toString('utf8').replace(/\0/g, '').replace(/^\uFFFD+|^\uFEFF/, '').trim(); } catch { return ''; } };

const target = await until('the window', async () => (await (await fetch('http://127.0.0.1:9333/json')).json())
  .find((t) => t.type === 'page' && /index\.html/.test(t.url)), 90000);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
const calls = new Map();
let n = 0;
ws.onmessage = ({ data }) => { const m = JSON.parse(data); calls.get(m.id)?.(m); calls.delete(m.id); };
const cdp = (method, params = {}) => new Promise((resolve) => { n += 1; calls.set(n, (m) => resolve(m.result || {})); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (expression) => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
const shot = async (name) => fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
fs.mkdirSync(shots, { recursive: true });

try {
  await until('the app', () => js('!!window.connChat && !document.querySelector("#boot:not(.bs-out)")'), 60000);
  say(true, 'the installed package opens');

  await js(`window.connChat.settings('updates')`);
  await until('the updates page', () => js(`document.body.innerText.includes('Microsoft Store keeps Conn up to date')`)).catch(() => null);
  say(await js(`document.body.innerText.includes('Microsoft Store keeps Conn up to date')`), 'updates are left to the Store');
  await shot('updates');
  await js(`window.connChat.settings('startup')`);
  await sleep(800);
  await shot('startup');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(500);

  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'T', code: 'KeyT', windowsVirtualKeyCode: 84, modifiers: 10 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'T', code: 'KeyT', windowsVirtualKeyCode: 84, modifiers: 10 });
  await until('a prompt', () => js(`/PS .*>/.test(document.querySelector('#terms .xterm-rows')?.innerText || '')`), 40000);
  // Once as a person types it, and again in the probe, a second PowerShell.
  await cdp('Input.insertText', { text: `conn --help *> "${out('typed')}"; powershell -ExecutionPolicy Bypass -File "${probe}"` });
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await until('the commands typed in the terminal', () => fs.existsSync(out('done')), 60000);
  await shot('terminal');
  say(true, 'the terminal runs commands');

  // Seen from out here, not from inside the package.
  const inside = path.join(localData, 'Packages', fs.readdirSync(path.join(localData, 'Packages')).find((d) => d.startsWith('Conn.Test')) || '');
  say(fs.existsSync(path.join(appData, 'conn-probe', 'a.txt')), 'a file written to AppData\\Roaming in the terminal is there for other programs');
  say(fs.existsSync(path.join(localData, 'conn-probe', 'b.txt')), 'a file written to AppData\\Local in the terminal is there for other programs');
  console.log('  in the package folder:', spawnSync('cmd', ['/c', 'dir', '/s', '/b', path.join(inside, 'LocalCache')], { encoding: 'utf8' }).stdout.split('\r\n').filter((l) => /probe/i.test(l)).join(' ') || 'nothing of it');
  say(spawnSync('reg', ['query', 'HKCU\\Software\\ConnProbe']).status === 0, 'a registry key written in the terminal is there for other programs');
  const own = path.join(inside, 'LocalCache', 'Roaming', 'conn');
  say(fs.existsSync(path.join(own, 'bin', 'node.cmd')), "Conn's own data is in the package's folder, where its agents can read it", fs.existsSync(own) ? fs.readdirSync(own).slice(0, 8).join(' ') : `no ${own}`);

  console.log('  conn is', read(out('which')));
  say(/commands:/.test(read(out('typed'))), '`conn --help` typed at the prompt', read(out('typed')).slice(0, 80));
  say(/commands:/.test(read(out('help'))), '`conn --help` in a PowerShell started there', read(out('help')).slice(0, 80));
  console.log('  conn open said:', read(out('open')).slice(0, 200));
  say(!/cannot|no window|error/i.test(read(out('state'))) && !!read(out('state')), '`conn state` in the terminal', read(out('state')).slice(0, 120));
  console.log('  its shim:', read(out('shim')));
  say(/^v\d+.* 2$/.test(read(out('node'))), 'the node Conn gives its agents runs', read(out('node')).slice(0, 160));

  const alias = path.join(localData, 'Microsoft', 'WindowsApps', 'conn.exe');
  const help = spawnSync(alias, ['--help'], { encoding: 'utf8', timeout: 30000 });
  say(/commands:/.test((help.stdout || '') + (help.stderr || '')), '`conn --help` in any other terminal', `${help.status} ${help.error?.message || ''}`);
  // `exit` is the command giving the prompt back; `close` comes only when
  // nothing it started still holds its output.
  const went = spawn(alias, ['.'], { cwd: second });
  let told = '';
  let shut = false;
  for (const stream of [went.stdout, went.stderr]) stream.on('data', (d) => { told += d; });
  went.on('close', () => { shut = true; });
  const began = Date.now();
  const left = await until('conn . to give the prompt back', () => went.exitCode !== null, 20000).catch(() => false);
  say(left, '`conn .` gives the prompt back', `${Date.now() - began} ms, ${told.trim()}`);
  await sleep(3000);
  // Known, and not a failure: the Conn it opened keeps the handles, so a script
  // that captures this command's output waits for Conn to quit. A prompt does not.
  console.log(`  its output is ${shut ? 'let go' : 'still held by the Conn it opened'}`);
  const file = path.join(home, '.conn', 'projects');
  const opened = await until('conn . to open its folder', () => fs.readdirSync(file).some((f) => f.includes('store-second')), 40000).catch(() => false);
  say(!!opened, '`conn .` in any other terminal opens that folder');
} catch (e) {
  say(false, e.message);
  await shot('failed').catch(() => {});
} finally {
  ws.close();
  try { execFileSync('taskkill', ['/f', '/im', 'conn.exe'], { stdio: 'ignore' }); } catch {}
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
