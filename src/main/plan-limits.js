'use strict';
// Each CLI's subscription windows, in one shape the Usage page can draw:
// { name, windows: [{ id, label, minutes, usedPercent, resetsAt, asOf }], extra },
// `minutes` the window's length, so a meter can tell a session window from a
// long one whatever the plan calls them (ChatGPT Go has one 30-day window).
//
// Claude answers through the SDK's usage call, which needs a session but not a
// turn: an idle query that is never sent a message asks the account for its
// limits and costs no tokens. Codex writes its latest limits into every
// transcript, so those are read back from disk when no chat is running.
const shellEnv = require('./shell-env');
const { claudeBinary } = require('./driver');

const PROBE_TIMEOUT_MS = 15000;
const PROBE_TTL_MS = 60000;

// The windows Claude names in a way a person would recognise. Anything else in
// rate_limits is an internal name with no label to give it, so it is left out.
const CLAUDE_WINDOWS = [
  ['five_hour', '5-hour session', 300],
  ['seven_day', 'Weekly, all models', 10080],
  ['seven_day_opus', 'Weekly, Opus', 10080],
  ['seven_day_sonnet', 'Weekly, Sonnet', 10080],
  ['seven_day_oauth_apps', 'Weekly, other apps', 10080],
  ['seven_day_cowork', 'Weekly, Cowork', 10080],
];

function fromClaude(plan, asOf = Date.now()) {
  if (!plan || plan.error || !plan.rate_limits) return null;
  const r = plan.rate_limits;
  const windows = CLAUDE_WINDOWS
    .filter(([id]) => r[id] && r[id].utilization != null)
    .map(([id, label, minutes]) => ({ id, label, minutes, usedPercent: r[id].utilization, resetsAt: r[id].resets_at || null, asOf }));
  const x = r.extra_usage;
  const extra = x?.is_enabled
    ? { used: x.used_credits / 10 ** (x.decimal_places || 0), limit: x.monthly_limit / 10 ** (x.decimal_places || 0), currency: x.currency }
    : null;
  return { name: plan.subscription_type || null, windows, extra };
}

// Codex calls its windows primary and secondary and says how long each one is.
function windowLabel(minutes) {
  if (minutes === 300) return '5-hour session';
  if (minutes === 10080) return 'Weekly';
  if (minutes && minutes % 1440 === 0) return `${minutes / 1440}-day`;
  if (minutes && minutes % 60 === 0) return `${minutes / 60}-hour`;
  return minutes ? `${minutes}-minute` : 'Window';
}

// Takes the rate_limits a transcript wrote, or what a live codex session
// reports through planUsage() (codex.js), which keeps the same shape.
function fromCodex(limits) {
  if (!limits) return null;
  const windows = ['primary', 'secondary']
    .filter((k) => limits[k])
    .map((k) => {
      const w = limits[k];
      const resetsAt = w.resets_at ? new Date(w.resets_at * 1000).toISOString() : null;
      // A window that reset after this was written has nothing spent in it now.
      const stale = resetsAt && Date.parse(resetsAt) < Date.now();
      return { id: k, label: windowLabel(w.window_minutes), minutes: w.window_minutes || null, usedPercent: stale ? 0 : (w.used_percent ?? 0), resetsAt: stale ? null : resetsAt, asOf: limits.asOf || Date.now() };
    });
  return { name: limits.plan_type || null, windows, extra: null };
}

/* Two readings of one plan made one. Within a window (the same reset) use
   only grows, so the higher reading wins: a stale or failed read (a long
   chat's CLI, a probe that came back empty) can no longer show 0% while the
   account says otherwise. A newer reset is a new window and replaces the
   old; a window one reading lacks is kept until it resets. */
const resetMinute = (w) => (w.resetsAt ? Math.round(Date.parse(w.resetsAt) / 60000) : null);
function mergePlan(a, b, now = Date.now()) {
  const open = (w) => !w.resetsAt || Date.parse(w.resetsAt) > now;
  const aw = (a?.windows || []).filter(open);
  const bw = (b?.windows || []).filter(open);
  if (!aw.length && !bw.length) return b?.windows?.length ? b : a?.windows?.length ? a : (b || a || null);
  const byId = new Map(aw.map((w) => [w.id, w]));
  for (const w of bw) {
    const had = byId.get(w.id);
    if (!had) { byId.set(w.id, w); continue; }
    const ra = resetMinute(had);
    const rb = resetMinute(w);
    if (ra != null && rb != null && ra !== rb) { byId.set(w.id, rb > ra ? w : had); continue; }
    const top = Number(w.usedPercent) >= Number(had.usedPercent) ? w : had;
    byId.set(w.id, { ...top, resetsAt: top.resetsAt || had.resetsAt || w.resetsAt, asOf: Math.max(had.asOf || 0, w.asOf || 0) || null });
  }
  const order = [...bw.map((w) => w.id), ...aw.map((w) => w.id)];
  const windows = [...new Set(order)].map((id) => byId.get(id));
  return { name: b?.name || a?.name || null, windows, extra: b?.extra ?? a?.extra ?? null };
}

let probed = null;
let probedAt = 0;
let probing = null;

async function claudeIdleProbe() {
  if (probed && Date.now() - probedAt < PROBE_TTL_MS) return probed;
  probing ||= (async () => {
    await shellEnv.ready();
    const bin = claudeBinary();
    if (!bin) return null;
    const sdk = await import('@anthropic-ai/claude-agent-sdk');
    let release;
    const idle = new Promise((r) => { release = r; });
    const abort = new AbortController();
    // It runs every two minutes and after every turn, so it starts none of the
    // person's hooks or MCP servers, nor a plugin's: one of those can be a
    // `docker run`, which on Windows and a Mac wakes a virtual machine. Their
    // settings still load, for the proxy, certificates or key helper in them.
    const q = sdk.query({
      prompt: (async function* () { await idle; })(),
      options: {
        cwd: require('os').homedir(), abortController: abort, env: shellEnv.env(), pathToClaudeCodeExecutable: bin,
        settingSources: ['user'],
        strictMcpConfig: true,
        settings: { disableAllHooks: true },
        settingsDelivery: 'argv',
      },
    });
    try {
      const plan = await Promise.race([
        q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(),
        new Promise((_, no) => { setTimeout(() => no(new Error('timed out')), PROBE_TIMEOUT_MS); }),
      ]);
      probed = plan;
      probedAt = Date.now();
      return plan;
    } catch {
      return null;
    } finally {
      release();
      abort.abort();
    }
  })().finally(() => { probing = null; });
  return probing;
}

module.exports = { fromClaude, fromCodex, mergePlan, windowLabel, claudeIdleProbe };
