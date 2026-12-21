'use strict';
/* Backup models (spec 16): when a teammate's model cannot be reached, the
   turn goes again on the next model in its list. Main decides here; the
   window switches the chat and sends again.

   Only an error that says the model is out of reach falls back. A refusal, a
   tool error, a network blip or a turn the person stopped is the same on any
   model, or not a failure of the model at all, so it never does. */
const { sameModel } = require('../shared/teammate');

const OVERLOADED = /overloaded|\b529\b|\b503\b|at capacity|temporarily unavailable|service unavailable/i;
const CLI_MISSING = /\bno \S+ on your path\b|not installed|\bENOENT\b|command not found/i;

const UNAVAILABLE = [
  { reason: 'not_signed_in', test: (e) => e.kind === 'auth' },
  { reason: 'rate_limited', test: (e) => e.kind === 'rate_limit' },
  { reason: 'overloaded', test: (e) => OVERLOADED.test(`${e.message || ''}\n${e.detail || ''}`) },
  { reason: 'cli_missing', test: (e) => CLI_MISSING.test(`${e.message || ''}\n${e.detail || ''}`) },
];

const SAID = {
  not_signed_in: 'signed out',
  rate_limited: 'rate limited',
  overloaded: 'overloaded',
  cli_missing: 'CLI not installed',
};

/* Why this error means the model is out of reach, or null. */
function unavailable(error) {
  if (!error || typeof error !== 'object') return null;
  return UNAVAILABLE.find((row) => row.test(error))?.reason || null;
}

/* The model to fall back to from `current` after `error`, or null. `models`
   is the teammate's ordered list; a choice not in it does not fall back. */
function nextModel(models, current, error) {
  const reason = unavailable(error);
  if (!reason || !Array.isArray(models)) return null;
  const at = models.findIndex((m) => sameModel(m, current));
  const to = at < 0 ? null : models[at + 1];
  return to ? { from: { provider: current.provider, model: current.model || '' }, to, reason, said: SAID[reason] } : null;
}

module.exports = { UNAVAILABLE, SAID, unavailable, nextModel };
