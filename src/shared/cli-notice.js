'use strict';
/* What a CLI says about the turn rather than in it: it is trying again, it
   moved to another model, a setting it was started with is going away. Both
   CLIs report these and Conn used to drop them, so a turn waiting out a retry
   looked like one that had hung.

   One shape for both: { type: 'notice', kind, text, detail? }. `retry` is a
   passing state, one line at a time, gone when the turn moves on. `info` and
   `warning` stay in the chat. */

const modelName = (id) => {
  const m = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?!\d)/i.exec(String(id || ''));
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : String(id || 'another model');
};

const seconds = (ms) => `${Math.max(1, Math.round(ms / 1000))}s`;

const WHY = {
  rate_limit: 'Claude is rate limited',
  overloaded: 'Claude is overloaded',
  server_error: 'Claude\'s servers had an error',
  authentication_failed: 'Claude could not check your login',
};

const notice = (kind, text, detail) => ({ type: 'notice', kind, text, ...(detail && detail !== text && { detail: String(detail).slice(0, 2000) }) });

function claudeRetry(msg) {
  if (msg.usage_limit?.resets_at) {
    const at = new Date(msg.usage_limit.resets_at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return notice('retry', `Claude hit its usage limit. It carries on by itself at ${at}.`);
  }
  const why = msg.no_response ? 'Claude has not answered yet'
    : WHY[msg.error] || (msg.error_status == null ? 'Claude could not be reached' : `Claude answered with an error (${msg.error_status})`);
  const tries = msg.max_retries ? ` (${msg.attempt} of ${msg.max_retries})` : '';
  return notice('retry', `${why}. Trying again in ${seconds(msg.retry_delay_ms || 0)}${tries}.`);
}

/* A message from the Agent SDK as a notice, or null for every other one. */
function claudeNotice(msg) {
  if (msg?.type !== 'system') return null;
  const why = msg.api_refusal_category ? ` (${msg.api_refusal_category})` : '';
  switch (msg.subtype) {
    case 'api_retry':
      return claudeRetry(msg);
    case 'model_refusal_fallback':
      return notice(
        'info',
        `${modelName(msg.original_model)} declined this${why}, so ${modelName(msg.fallback_model)} answered.${msg.scope === 'local' ? '' : ' The rest of this chat stays on it.'}`,
        msg.api_refusal_explanation,
      );
    case 'model_refusal_no_fallback':
      return notice('warning', `${modelName(msg.original_model)} declined this${why}.`, msg.api_refusal_explanation);
    case 'informational':
      return msg.level !== 'info' && String(msg.content || '').trim()
        ? notice(msg.level === 'warning' ? 'warning' : 'info', String(msg.content).trim())
        : null;
    case 'session_writes_lost':
      return notice('warning', msg.lost?.includes('transcript')
        ? 'The disk is full, so Claude could not save the end of this chat.'
        : 'The disk is full, so Claude could not save its settings.');
    default:
      return null;
  }
}

/* A codex notification as a notice, or null. `once` marks one about how codex
   is set up rather than about this chat: the same words come with every
   session, so the caller says them once. */
function codexNotice(method, params = {}) {
  if (method === 'error') {
    return params.willRetry ? notice('retry', `Codex is trying again: ${params.error?.message || 'the connection dropped'}`, params.error?.additionalDetails) : null;
  }
  if (method === 'model/rerouted') {
    const why = params.reason === 'highRiskCyberActivity' ? ' after a cyber-safety check' : '';
    return notice('info', `Codex moved this turn from ${params.fromModel} to ${params.toModel}${why}.`);
  }
  const said = String(params.message || params.summary || '').trim();
  // A machine where bubblewrap can never work hears this at every start.
  if (!said || /bubblewrap|user namespaces/i.test(said)) return null;
  // How Conn asks codex for a chat, which is nothing for the person to act on.
  if (/thread\/(?:turns|items)\/list|excludeTurns/.test(said)) return null;
  // The question tool is on because Conn turned it on. Any other feature named
  // here is the person's own doing, so that warning still shows.
  if (/^Under-development features enabled: default_mode_request_user_input\./.test(said)) return null;
  if (method === 'warning') return notice('info', `Codex: ${said}`);
  if (method === 'configWarning' || method === 'deprecationNotice') return { ...notice('info', `Codex: ${said}`, params.details), once: true };
  return null;
}

module.exports = { claudeNotice, codexNotice };
