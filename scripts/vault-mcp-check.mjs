/* MCP tokens in the vault (docs/plans/vault/plan.md, phase 2): a token a
   server is added with goes into the vault and never into mcp.json, one
   already there moves on the vault opening, the launch line carries a key
   rather than the token, the bridge hands the headers only to the right
   key, and removing the server deletes the item. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-mcp-'));
process.env.HOME = home;
const require = createRequire(import.meta.url);
const registry = require('../src/main/mcp-registry.js');

let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };
const items = new Map();
let next = 0;
const sealer = {
  seal: (name, headers) => { const id = `item-${++next}`; items.set(id, JSON.stringify(headers)); return id; },
  open: (id) => (items.has(id) ? JSON.parse(items.get(id)) : null),
  drop: (id) => items.delete(id),
};
const file = () => fs.readFileSync(registry.FILE, 'utf8');

try {
  {
    registry.add('old', { type: 'http', url: 'https://old.example/mcp', headers: { Authorization: 'Bearer tok_old_123456' } });
    assert.match(file(), /tok_old_123456/, 'before the vault opens it stays where it was');
    registry.useVault(sealer);
    assert.doesNotMatch(file(), /tok_old_123456/);
    assert.deepEqual(registry.read().old.headerKeys, ['Authorization']);
    pass('a token already in mcp.json moves into the vault when it opens');
  }

  {
    registry.add('docs', { type: 'http', url: 'https://docs.example/mcp', headers: { Authorization: 'Bearer tok_docs_abcdef', 'X-Team': '${TEAM_ID}' } });
    const saved = registry.read().docs;
    assert.doesNotMatch(file(), /tok_docs_abcdef/);
    assert.deepEqual(saved.headers, { 'X-Team': '${TEAM_ID}' }, 'a ${VAR} header is no secret and stays');
    const launch = registry.launchList('/bin/node', { CONN_BRIDGE_URL: 'http://127.0.0.1:1', CONN_TOKEN: 'bridge' }).find((s) => s.name === 'docs');
    assert.ok(!JSON.stringify(launch).includes('tok_docs_abcdef'), 'the launch line has no token');
    assert.equal(launch.env.CONN_TOKEN, 'bridge');
    assert.match(launch.env.CONN_MCP_KEY, /^[0-9a-f]{48}$/);
    const proxy = registry.proxyLaunch('docs');
    assert.ok(proxy.args.includes('Authorization:${CONN_MCP_HEADER_AUTHORIZATION}'), 'the proxy still sends the header');
    assert.equal(registry.headersForProxy('docs', launch.env.CONN_MCP_KEY).CONN_MCP_HEADER_AUTHORIZATION, 'Bearer tok_docs_abcdef');
    assert.equal(registry.headersForProxy('docs', 'f'.repeat(48)), null);
    assert.equal(registry.headersForProxy('docs', undefined), null);
    assert.equal(registry.headersForProxy('old', launch.env.CONN_MCP_KEY), null, 'one server key opens no other');
    assert.ok(!JSON.stringify(registry.listed([])).includes('item-'), 'the panel is not told the item');
    pass('a new server keeps its token in the vault and only its own key gets it back');
  }

  {
    const before = items.size;
    registry.remove('docs');
    assert.equal(items.size, before - 1);
    registry.add('old', { type: 'http', url: 'https://old.example/mcp', headers: { Authorization: 'Bearer tok_new_999999' } });
    assert.equal(items.size, before - 1, 'replacing a server drops its old item');
    pass('removing or replacing a server deletes its vault item');
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
console.log(`${passed} checks passed`);
