/* Which chat a call to the bridge speaks for. The bridge's token is in ~/.conn,
   where any program of the person's can read it, so a chat's name counts only
   from the MCP server Conn started for that chat. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-bridge-chat-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
const { Bridge } = createRequire(import.meta.url)('../src/main/bridge.js');

const ran = [];
const bridge = new Bridge({ cwds: [home], run: (tool, _args, _from, chat) => { ran.push(chat); return { result: { url: chat } }; } });
await bridge.start();
const call = (headers) => fetch(`${bridge.url}/tool/state`, { method: 'POST', body: '{}', headers: { 'x-conn-token': bridge.token, ...headers } }).then((r) => r.status);
const ada = bridge.env('ada').CONN_CHAT_KEY;

const refused = [
  { 'x-conn-chat': 'ada' }, { 'x-conn-chat': 'ada', 'x-conn-chat-key': '' }, { 'x-conn-chat': 'ada', 'x-conn-chat-key': bridge.token },
  { 'x-conn-chat': 'grace', 'x-conn-chat-key': ada }, { 'x-conn-chat': '', 'x-conn-chat-key': ada }, { 'x-conn-chat': '%', 'x-conn-chat-key': ada },
];
for (const headers of refused) assert.equal(await call(headers), 403, JSON.stringify(Object.keys(headers)));
assert.deepEqual(ran, [], 'nothing ran for a chat the caller was not started for');

const odd = 'c:claude:/home/me/my project é';
assert.equal(await call({ 'x-conn-chat': encodeURIComponent(odd), 'x-conn-chat-key': bridge.env(odd).CONN_CHAT_KEY }), 200);
assert.equal(await call({}), 200);
assert.deepEqual(ran.splice(0), [odd, null], 'its own chat, and none for a terminal');

for (const file of fs.readdirSync(path.join(home, '.conn'), { recursive: true }).map((f) => path.join(home, '.conn', String(f))).filter((f) => fs.statSync(f).isFile())) {
  assert.ok(!fs.readFileSync(file, 'utf8').includes(bridge.chatSecret.toString('hex')), file);
}
assert.equal(bridge.env().CONN_CHAT_KEY, undefined, 'a terminal is given no key');
assert.notEqual(new Bridge({ cwds: [] }).env('ada').CONN_CHAT_KEY, ada, 'and one from another run is worth nothing');

const client = new Client({ name: 'check', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [fileURLToPath(new URL('../mcp/server.js', import.meta.url))], env: { ...process.env, ...bridge.env('ada') },
}));
assert.ok(!(await client.callTool({ name: 'browser_state', arguments: {} })).isError, 'the real server says whose it is');
assert.deepEqual(ran, ['ada']);
await client.close();

bridge.stop();
fs.rmSync(home, { recursive: true, force: true });
console.log('bridge-chat-check: all passed');
process.exit(0);
