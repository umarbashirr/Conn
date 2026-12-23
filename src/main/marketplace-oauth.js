'use strict';

const fs = require('fs');
const path = require('path');

const FILE = 'marketplace-oauth.json';

function fromEnv(env = process.env) {
  const clientId = env.CONN_GITHUB_CLIENT_ID?.trim();
  const slug = env.CONN_GITHUB_APP_SLUG?.trim();
  const googleId = env.CONN_GMAIL_CLIENT_ID?.trim();
  const googleSecret = env.CONN_GMAIL_DESKTOP_CLIENT_SECRET?.trim();
  const serverUrl = env.CONN_SERVER_URL?.trim();
  return {
    ...(clientId && slug && { github: { clientId, slug } }),
    ...(googleId && googleSecret && { gmail: { clientId: googleId, clientSecret: googleSecret } }),
    // The Conn server this build uses until the person sets their own.
    ...(serverUrl && { server: { url: serverUrl } }),
  };
}

function load(resourcesDir) {
  if (!resourcesDir) return fromEnv();
  const file = path.join(resourcesDir, FILE);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) ?? {};
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('Could not read Marketplace OAuth configuration.');
    return {};
  }
}

module.exports = { FILE, fromEnv, load };
