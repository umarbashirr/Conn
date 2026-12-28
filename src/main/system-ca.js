'use strict';
/* Node trusts a list of certificate authorities it carries itself, not the
   computer's. An antivirus, or a company's network, that looks into secure
   traffic signs it with a certificate the computer was told to trust, so a
   browser works there while every request of Conn's own failed with "self
   signed certificate in certificate chain".

   This adds the computer's list to Node's, for every connection the process
   makes from then on. A certificate neither of them has is still refused. */
const tls = require('tls');

function add(system) {
  if (!system.length || !tls.setDefaultCACertificates) return false;
  tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...system])]);
  return true;
}

// For Conn's helper processes, before their first request.
function trustSystem() {
  try { return add(tls.getCACertificates('system')); } catch { return false; }
}

let trusted = null;
/* For the app. Reading the list can take a while on a Mac, so it is done on a
   thread of its own and the window does not wait for it. Never rejects. */
function trustSystemSoon() {
  trusted ??= new Promise((resolve) => {
    const { Worker } = require('worker_threads');
    const reader = new Worker("require('worker_threads').parentPort.postMessage(require('tls').getCACertificates('system'))", { eval: true });
    reader.once('message', (system) => { try { resolve(add(system)); } catch { resolve(false); } });
    reader.once('error', () => resolve(false));
    reader.once('exit', () => resolve(false));
  }).catch(() => false);
  return trusted;
}

// The errors of a certificate that is still not trusted.
const NOT_TRUSTED = new Set(['SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT']);
const notTrusted = (e) => NOT_TRUSTED.has(e?.code) || NOT_TRUSTED.has(e?.cause?.code);

module.exports = { trustSystem, trustSystemSoon, notTrusted };
