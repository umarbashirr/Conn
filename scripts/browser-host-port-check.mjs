import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { normalizeUrl } = require('../src/main/url.js');

for (const [input, expected] of [
  ['dev.example.com:8080', 'http://dev.example.com:8080'],
  ['dev.example.com:8080/path?x=1#section', 'http://dev.example.com:8080/path?x=1#section'],
  ['dev.example.com:8080?x=1', 'http://dev.example.com:8080?x=1'],
  ['localhost:3000', 'http://localhost:3000'],
  ['https://example.com:8443/path', 'https://example.com:8443/path'],
  ['example.com', 'https://example.com'],
]) assert.equal(normalizeUrl(input), expected);
assert.throws(() => normalizeUrl('javascript:alert(1)'), /blocked URL scheme/);
console.log('Browser host and port checks passed');
