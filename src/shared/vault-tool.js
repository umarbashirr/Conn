'use strict';
/* vault_list and vault_fill: how an agent uses the person's logins, contact
   details and cards without seeing them. vault_list names what this chat may
   use; vault_fill puts an item's fields into the page in the browser pane,
   main reading the values from the vault itself. Neither returns a value. */
const { FILL_FIELDS } = require('./vault-kinds');

const LIST = 'vault_list';
const FILL = 'vault_fill';

const LIST_DESCRIPTION = 'List the logins, contact details and cards from the Conn vault that you may fill into the browser pane, and the environment secrets your shell commands have. Values are never shown.';
const FILL_DESCRIPTION = 'Fill fields of a page in the browser pane from a Conn vault item, without seeing the values. Take a snapshot first and pass the ref of each input. A login fills username and password; contact info fills name, email, phone, address1, address2, city, region, postal, country; a card fills number, name, expiry (MM/YY), expMonth, expYear, cvc. Pass submit to click a button after filling. The person is asked first when the page is not on the login\'s saved site, and every time a card is used.';

const FIELD_NAMES = [...new Set(Object.values(FILL_FIELDS).flat())];

function listSchema() {
  return {};
}

function fillSchema(z) {
  return {
    item: z.string().min(1).max(128).describe('The item id from vault_list.'),
    fields: z.record(z.string(), z.string().min(1).max(200)).describe('Which element to fill with which field, as { field: ref }, e.g. { "username": "e4", "password": "e5" }.'),
    submit: z.string().min(1).max(200).optional().describe('A ref or selector to click once the fields are filled.'),
  };
}

const vaultTool = (name) => typeof name === 'string' && /^(?:mcp__(?:preview|conn)__|conn-|conn_)?vault_(?:list|fill)$/.test(name);

module.exports = { LIST, FILL, LIST_DESCRIPTION, FILL_DESCRIPTION, FIELD_NAMES, listSchema, fillSchema, vaultTool };
