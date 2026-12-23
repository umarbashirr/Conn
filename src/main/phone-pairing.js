'use strict';

/* The pairing a phone holds, kept across restarts so it is scanned once: the
   token that seals the link, and the secret that names this computer's room on
   a Conn server. Only this user can read the file. Unpair replaces both. */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TOKEN = /^[0-9a-f]{48}$/;
const SECRET = /^[0-9a-f]{64}$/;

function freshPairing() {
  return { token: crypto.randomBytes(24).toString('hex'), secret: crypto.randomBytes(32).toString('hex') };
}

function pairingFile(file) {
  return {
    read() {
      try {
        const { token, secret } = JSON.parse(fs.readFileSync(file, 'utf8'));
        return TOKEN.test(token) && SECRET.test(secret) ? { token, secret } : null;
      } catch {
        return null;
      }
    },
    write(pairing) {
      const tmp = `${file}.${process.pid}`;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(tmp, `${JSON.stringify(pairing)}\n`, { mode: 0o600 });
        fs.renameSync(tmp, file);
      } catch (err) {
        // The link still works; the phone has to scan again after a restart.
        console.warn(`[conn] could not keep the phone pairing: ${err.message}`);
      }
    },
  };
}

module.exports = { freshPairing, pairingFile };
