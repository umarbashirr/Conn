'use strict';
/* Approval rules for Marketplace app actions (spec 15): the pure part, read
   by main's store and gate (main/app-approvals.js) and the window's rule list.
   A rule says, for one teammate, app and action, whether Conn asks first. No
   rule means the action's default: reads go through, writes ask. */
const github = require('./github-tool');
const gmail = require('./gmail-tool');

const APPS = Object.freeze({
  github: { name: 'GitHub', tool: github },
  gmail: { name: 'Gmail', tool: gmail },
});
const DECISIONS = ['ask', 'allow'];
const VERSION = 1;

const keyOf = ({ teammate, app, action }) => `${teammate}:${app}:${action}`;
const known = (app, action) => Object.hasOwn(APPS, app) && Object.hasOwn(APPS[app].tool.ACTIONS, action);
const defaultOf = (entry) => (entry.writes ? 'ask' : 'allow');
const defaultFor = (app, action) => defaultOf(APPS[app].tool.ACTIONS[action]);

/* A rule as stored, or null for anything that is not one. The teammate id is
   only checked for shape: a rule for a teammate who is gone is never asked. */
function ruleOf(raw) {
  const { teammate, app, action, decision } = raw && typeof raw === 'object' ? raw : {};
  if (typeof teammate !== 'string' || !teammate || teammate.includes(':')) return null;
  if (!known(app, action) || !DECISIONS.includes(decision)) return null;
  return { teammate, app, action, decision };
}

// The rules in a parsed file, keyed; whatever is not a rule is dropped.
function parse(data) {
  const rules = {};
  const raw = data && typeof data === 'object' && data.rules && typeof data.rules === 'object' ? data.rules : {};
  for (const value of Object.values(raw)) {
    const rule = ruleOf(value);
    if (rule) rules[keyOf(rule)] = rule;
  }
  return rules;
}

function decisionFor(rules, teammate, app, action) {
  return rules[keyOf({ teammate, app, action })]?.decision ?? defaultFor(app, action);
}

// One teammate's rows for one app, in the tool table's order, for the window.
function actionsFor(rules, teammate, app) {
  return Object.entries(APPS[app].tool.ACTIONS).map(([action, { label, writes }]) => ({
    action, label, writes, decision: decisionFor(rules, teammate, app, action),
  }));
}

const refusal = (app, action) => `The person denied this ${APPS[app].name} action (${APPS[app].tool.ACTIONS[action].label.toLowerCase()}). `
  + 'Don\'t retry it; say in your reply what you needed it for.';

module.exports = { APPS, DECISIONS, VERSION, keyOf, known, defaultOf, defaultFor, ruleOf, parse, decisionFor, actionsFor, refusal };
