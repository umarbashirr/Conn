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

/* Whether the turn had begun to act: any tool it called, finished or not, may
   have changed something. The next model then goes on from there. Sending the
   message again would do it all twice. */
const acted = (trace) => (trace?.steps || []).some((s) => s.kind === 'tool');

/* Automatic backup: past the end of the list, a model on another agent the
   person is signed in to. */

const MINUTE = 60 * 1000;
const OUT_MS = { rate_limited: 30 * MINUTE, not_signed_in: 10 * MINUTE, overloaded: 10 * MINUTE, cli_missing: 10 * MINUTE };

/* Which agents were out of reach lately, and until when. An agent that failed
   is not picked again until then, so two spent plans cannot pass a chat back
   and forth. A turn that works on it clears it. */
function createOutages({ now = Date.now } = {}) {
  const until = new Map();
  return {
    failed(provider, error) {
      const reason = unavailable(error);
      if (reason) until.set(provider, Math.max(now() + OUT_MS[reason], reason === 'rate_limited' ? Number(error.retryAt) || 0 : 0));
    },
    worked(provider) { until.delete(provider); },
    out: (provider) => (until.get(provider) || 0) > now(),
  };
}

// The windows that stop every model on a plan. Claude's per-model ones do not.
const WHOLE_PLAN = new Set(['five_hour', 'seven_day', 'primary', 'secondary']);
function usedOf(plan, now) {
  const open = (plan?.windows || []).filter((w) => WHOLE_PLAN.has(w.id) && !(w.resetsAt && Date.parse(w.resetsAt) <= now));
  return open.length ? Math.max(...open.map((w) => Number(w.usedPercent) || 0)) : null;
}

/* The automatic pick after `error` on `current`, or null when no other agent
   can take the turn. `providers` is each agent's state, `catalog` every listed
   model, `chosen(id)` the model the person last used on an agent, `plans` the
   plan meters by agent. Best first: an account Conn can see before one it
   cannot, OpenCode last (its free models are not a subscription), then the
   plan with the most left. An unknown plan counts as half used. */
function autoModel({ models, current, error, providers, catalog, chosen, plans, out, now = Date.now() }) {
  const reason = unavailable(error);
  if (!reason) return null;
  const modelOn = (id) => {
    const own = (models || []).find((m) => m.provider === id);
    if (own) return own.model || '';
    const usable = (catalog || []).filter((m) => m.provider === id && m.open !== false);
    const want = chosen(id) || '';
    if (id === 'claude' || usable.some((m) => m.value === want)) return want;
    return usable[0]?.value || null;
  };
  const rows = (providers || [])
    .filter((p) => p.id !== current.provider && p.installed && p.status === 'ready' && !out(p.id))
    .map((p) => ({ provider: p.id, model: modelOn(p.id), account: !!p.account, used: usedOf(plans?.[p.id], now) }))
    .filter((r) => r.model !== null && !(r.used >= 100))
    .sort((a, b) => (a.provider === 'opencode') - (b.provider === 'opencode')
      || b.account - a.account
      || (a.used ?? 50) - (b.used ?? 50));
  if (!rows.length) return null;
  const { provider, model } = rows[0];
  return { from: { provider: current.provider, model: current.model || '' }, to: { provider, model }, reason, said: SAID[reason], auto: true };
}

module.exports = { acted, UNAVAILABLE, SAID, unavailable, nextModel, createOutages, autoModel };
