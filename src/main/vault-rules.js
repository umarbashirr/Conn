'use strict';
/* When filling a page from the vault needs the person's yes, and when it is
   refused outright. index.js asks here before a value leaves the vault. */
const kinds = require('../shared/vault-kinds');

/**
 * The reason a card gives before `item` is filled on `host`, or null when
 * nothing needs asking. `sites` are the origins of the forms it goes into.
 * `granted` is the person's Always for this item on this site in this chat.
 */
function askBeforeFill(item, { host, sites, granted }) {
  const strange = item.kind === 'login' ? sites.find((s) => !kinds.sameSite(item.meta.site, s)) : null;
  const lookalike = strange ? `This form is from ${kinds.hostOf(strange)}, but the login was saved for ${kinds.hostOf(item.meta.site)}. Only allow this if it's the same service as the saved site. A lookalike site could take your password.` : null;
  // Every 1Password use is the person's to approve.
  if (item.source === '1password') return [`Fill ${item.name} from 1Password on ${host}.`, lookalike].filter(Boolean).join(' ');
  if (granted) return null;
  if (lookalike) return lookalike;
  if (item.kind === 'card') return `Fill your ${item.meta.brand} card ending ${item.meta.last4} on ${host}.`;
  if (item.kind === 'contact') return `Fill your contact details (${item.name}) on ${host}.`;
  return null;
}

// Why nothing may be filled in this mode, or null.
const refuseFill = (mode) => (mode === 'plan' ? 'plan mode only looks at the page' : null);

module.exports = { askBeforeFill, refuseFill };
