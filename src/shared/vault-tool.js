'use strict';
/* vault_list, vault_request and vault_fill: how an agent uses the person's
   logins, contact details and cards without seeing them. vault_list names
   what this chat may use; vault_request asks the person, on a card in the
   chat, for one that is missing; vault_fill puts an item's fields into the
   page in the browser pane, main reading the values from the vault itself.
   None of them takes or returns a value, a username or a card digit. */
const { FILL_FIELDS } = require('./vault-kinds');

const LIST = 'vault_list';
const REQUEST = 'vault_request';
const FILL = 'vault_fill';
const NAMES = [LIST, REQUEST, FILL];

const LIST_DESCRIPTION = 'List the logins, contact details and cards from the Conn vault that you may fill into the browser pane, and the environment secrets your shell commands have. Values are never shown.';
const REQUEST_DESCRIPTION = 'Ask the person for a login, card, contact details or a one-time code the page in the browser pane needs. They type it into a private card in this chat; it goes to the encrypted vault and you never see it. Open the page that needs it first. If the vault already has a match you are told, and nobody is asked. login, card and contact answer with an item id for vault_fill. code is typed straight into field and never saved. Pass item to replace a saved one the site refused.';
const FILL_DESCRIPTION = 'Fill fields of a page in the browser pane from a Conn vault item, without seeing the values. Take a snapshot first and pass the ref of each input. A login fills username and password; contact info fills name, email, phone, address1, address2, city, region, postal and country; a card fills number, name, expiry (MM/YY), expMonth, expYear and cvc. The person is asked first for a card or contact info, and for a login on a site it was not saved for.';

const REQUEST_KINDS = ['login', 'card', 'contact', 'code'];
const FIELD_NAMES = [...new Set(Object.values(FILL_FIELDS).flat())];

function listSchema() {
  return {};
}

function requestSchema(z) {
  return {
    kind: z.enum(REQUEST_KINDS),
    reason: z.string().max(200).optional().describe('One short line for the person: what you need it for.'),
    item: z.string().min(1).max(128).optional().describe('The id of a saved item to replace, when the site refused it.'),
    field: z.string().min(1).max(200).optional().describe('For a code: the ref of the input it goes into.'),
    submit: z.string().min(1).max(200).optional().describe('For a code: a ref to click once it is typed.'),
  };
}

function fillSchema(z) {
  return {
    item: z.string().min(1).max(128).describe('The item id from vault_list or vault_request.'),
    fields: z.record(z.string(), z.string().min(1).max(200)).describe('Which element to fill with which field, as { field: ref }, e.g. { "username": "e4", "password": "e5" }.'),
    submit: z.string().min(1).max(200).optional().describe('A ref or selector to click once the fields are filled.'),
  };
}

// name, description, schema and whether it only reads, for both transports.
const table = (z) => [
  [LIST, LIST_DESCRIPTION, listSchema(z), true],
  [REQUEST, REQUEST_DESCRIPTION, requestSchema(z), false],
  [FILL, FILL_DESCRIPTION, fillSchema(z), false],
];

const vaultTool = (name) => typeof name === 'string' && /^(?:mcp__(?:preview|conn)__|conn-|conn_)?vault_(?:list|request|fill)$/.test(name);
const isRoute = (name) => NAMES.includes(name);

module.exports = {
  LIST, REQUEST, FILL, NAMES, REQUEST_KINDS, LIST_DESCRIPTION, REQUEST_DESCRIPTION, FILL_DESCRIPTION, FIELD_NAMES,
  listSchema, requestSchema, fillSchema, table, vaultTool, isRoute,
};
