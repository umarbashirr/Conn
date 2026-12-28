'use strict';
// The agent panel's runtime. Runs Claude in-process through the Agent SDK, with
// the preview browser handed over as native tools so nothing has to be wired up
// by the user.
const { randomUUID } = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { browserTools, toolContent, planBatch, runBatch, batchContent, INSTRUCTIONS, ALWAYS_LOADED } = require('../shared/browser-tools');
const threadTool = require('../shared/thread-tool');
const teamTool = require('../shared/team-message');
const routineTools = require('../shared/routine-tool');
const actionTools = require('../shared/action-tool');
const workTools = require('../shared/work-tool');
const hireTools = require('../shared/hire-tool');
const memoryTools = require('../shared/memory-tool');
const recallTools = require('../shared/recall-tool');
const skillTools = require('../shared/skill-tool');
const githubTool = require('../shared/github-tool');
const vaultTool = require('../shared/vault-tool');
const gmailTool = require('../shared/gmail-tool');
const { refusal: guardRefusal } = require('../shared/project-guard');
const botMode = require('../shared/bot-mode');
const { viewSkills } = require('./skills/plugin-view');
const { claudeBinary, takesThinkingDisplay, mcpServersDelivery, settingsDelivery } = require('./driver');
const { claudeNotice } = require('../shared/cli-notice');
const { formOf } = require('../shared/mcp-form');
const { SDK_MODE, isMode, normalizeMode, decide } = require('./modes');
const { createReach } = require('./reach');
const { ruleFor, refusalsOf, hookWatch, toolLists } = require('./permission-rules');
const shellEnv = require('./shell-env');
const { asksEachTime } = require('../shared/tool-summary');
const { isTrusted, gitEnv } = require('./folder-trust');
const { ownLocalServers } = require('./catalog');
const launchConfig = require('./launch-config');
const { handOver } = require('./handover');

// How long a browser tool waits to learn which agent called it. The CLI
// announces the tool_use a beat after it starts running the tool, so the first
// call from a subagent would otherwise be attributed to nobody.
const OWNER_WAIT = 400;


// What Conn asks for when it compacts a Claude chat (section 8.4).
const { COMPACT_PROMPT } = require('../shared/context-policy');
const LIGHT_TOOLS = ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'AskUserQuestion'];
// The CLI's default tool set (as of 2.1.346), plus TodoWrite. The CLI offers its
// plan tools by default only on older models, and no setting or environment
// variable turns them on for the rest: naming the tool in `tools` is the only
// way, and `tools` replaces the default set rather than adding to it. Conn's
// plan list is drawn from TodoWrite calls, so every model gets it.
const FULL_TOOLS = [
  'Agent', 'AskUserQuestion', 'Bash', 'CronCreate', 'CronDelete', 'CronList', 'Edit', 'EnterPlanMode',
  'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'ListAgents', 'Monitor', 'NotebookEdit', 'Read', 'ReportFindings',
  'ScheduleWakeup', 'SendMessage', 'Skill', 'TaskStop', 'TodoWrite', 'ToolSearch', 'WebFetch', 'WebSearch', 'Workflow',
  'Write',
];

class AgentSession extends EventEmitter {
  constructor({ cwd, invoke, resume, model, mode, effort, settings, mcpOff, shared, cliVersion, instructions, env, vault, guard, reach, team, routines, hire, memory, recall, skills, plugins, actions, work, github, gmail, light, bot, suggest }) {
    super();
    this.cwd = cwd;
    // Settled when the session starts, as the settings it loads are.
    this.trusted = isTrusted(cwd);
    this.invoke = invoke;              // (bridgeTool, args, actor) => Promise<result>
    this.env = env || {};              // vault secrets for this chat
    this.resume = resume || null;      // session id to continue, from history.js
    this.suggest = suggest === true;   // ask for a likely next prompt after each turn
    this.queue = [];
    this.waiting = null;
    this.closed = false;
    this.busy = false;
    this.pending = new Map();          // permission id -> resolve
    this.grants = new Set();           // browser tools and edits the human chose Always for
    // Aborted by interrupt() and stop(). A running batch checks it between
    // steps, because the CLI does not abort a tool call it stops the turn on.
    this.halt = new AbortController();
    // The mode the composer shows. The SDK is told the closest of its own modes.
    // decide() is what actually gates the call, and it is the same function the
    // other agents use.
    this.mode = normalizeMode(mode);
    // A teammate's projects' folders, where it may not write (project-guard.js).
    this.guard = Array.isArray(guard) ? guard : [];
    // The chat's folders and the websites it was let onto (reach.js).
    this.reach = createReach(reach);
    this.permissionMode = this.#sdkMode(this.mode);
    this.preface = null;
    // Chosen from the cached catalogue before any session existed, so the first
    // query starts on the right model instead of switching after it is up.
    this.model = model || null;
    this.effort = effort || null;
    this.cliVersion = cliVersion || null; // of the binary this session will spawn, when the driver has read it
    // A teammate's standing instructions. Appended to the system prompt, after
    // Conn's own browser notes, so they ride every turn of every session the
    // chat starts and never show up as something the person typed.
    this.instructions = typeof instructions === 'string' ? instructions.trim() : '';
    // A teammate without Full Claude setup (teammates.js fullSetup).
    this.light = light === true;
    // Bot mode (spec 17): none of the person's own Claude setup, whatever
    // Full Claude setup says; that switch then only decides the tools.
    this.bot = bot === true;
    // Whether the chat is a teammate's on a team of two or more with messaging
    // on, so it is offered message_teammate. Settled at the start, when a
    // session's tools are fixed; what it is told about the team comes in with `instructions`.
    this.team = team === true;
    // Whether the chat is a teammate's, so it is offered the routine tools
    // (teammates phase 4); a teammate alone on its team has them too.
    this.routines = routines === true;
    // Whether the chat is the lead's, so it is offered create_teammate and edit_teammate.
    this.hire = hire === true;
    // Whether the chat's teammate keeps notes (phase 5), so it is offered the
    // memory tools. Settled when the session starts.
    this.memory = memory === true;
    // Conn skills (phase 6): null, or { save } while the teammate is given
    // Conn's library, so it is offered list_skills and read_skill, and
    // save_skill unless saving is off. The skills themselves come as the
    // conn-skills local plugin in `plugins`, which the CLI loads natively.
    this.github = !!github;
    // The vault tools, and whether they are loaded from the start ('loaded', a
    // teammate's chat) or found when wanted.
    this.vault = vault || false;
    this.gmail = !!gmail;
    this.skills = skills && typeof skills === 'object' ? { save: skills.save !== false } : null;
    // Whether Conn keeps the teammate's history (phase 5b), so it is offered
    // search_history, read_history and work.
    this.recall = recall === true;
    // The messenger (phase 6c): ask_person while the messenger is on for a
    // teammate's chat, the project work tools while it has projects.
    this.actions = actions === true;
    this.work = work === true;
    this.plugins = Array.isArray(plugins) ? plugins.filter((p) => p?.type === 'local' && p.path) : [];
    // Skills switched off and project servers rejected, in the shape the CLI's
    // own settings use. catalog.js works these out; see sessionSettings there.
    this.settings = settings && Object.keys(settings).length ? settings : null;
    // Servers no settings file can reject, dropped once the session is up.
    this.mcpOff = mcpOff || [];
    this.sessionId = null;
    this.query = null;
    this.starting = null;
    // Who is driving. A subagent's tool calls are only distinguishable from the
    // main thread's by working backwards: the permission callback knows the
    // agent id outright, and failing that the assistant message carrying the
    // tool_use names the Agent call it belongs to. See #actorFor.
    this.owners = new Map();           // inner tool_use id -> agent id | 'main'
    this.ownerWaits = new Map();       // inner tool_use id -> resolve
    this.tasks = new Map();            // agent id -> { toolUseId, type, description }
    this.unfinished = new Set();       // agent ids that have started and not yet reported back
    this.wakes = false;                // it asked to be woken later, so it is not stopped for being idle
    this.byToolUse = new Map();        // Agent tool_use id -> agent id
    // Held for setMcpServers: it replaces the whole dynamic set, so the browser
    // tools have to be handed back every time or they go with it.
    this.preview = null;
    // Conn's own servers start in the dynamic set, so they survive every
    // setMcpServers call the same way.
    this.dynamic = Object.fromEntries((shared || []).map(({ name, ...s }) => [name, { type: 'stdio', ...s }]));
  }

  start() {
    return (this.starting ||= this.#boot());
  }

  async #boot() {
    // Before anything spawns: the CLI is about to be started with whatever
    // environment this returns, and a chat sent seconds after launch would
    // otherwise race the shell and go out without the user's own settings.
    await shellEnv.ready();
    const sdk = await import('@anthropic-ai/claude-agent-sdk');
    const { z } = await import('zod');

    const tools = this.browserHandlers(z).map((h) => sdk.tool(h.name, h.description, h.schema, h.handler, { alwaysLoad: h.alwaysLoad }));

    this.preview = tools.length ? sdk.createSdkMcpServer({ name: 'preview', version: '0.1.0', tools }) : null;
    // Conn ships no claude of its own, so this is the whole session. Say it
    // here rather than let the SDK fail on a spawn: its own error names a
    // missing optional dependency, which is nothing the person can act on.
    const bin = claudeBinary();
    if (!bin) throw new Error('No claude on your PATH. Install the Claude CLI, then open a new chat.');
    // Windows will not start a .cmd without a shell (spawn EINVAL), and this
    // is one Conn could not see through (driver.js).
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
      throw new Error(`Conn found claude at ${bin}, a wrapper script Windows will not start directly. Install Claude with its native installer (claude.exe), or set the path to claude.exe in Settings › Claude, then open a new chat.`);
    }
    this.emit('stderr', `using claude binary at ${bin}\n`);
    // Worth saying out loud. When this is wrong the CLI asks for a login, and
    // there is nothing else on screen to explain why.
    const base = shellEnv.baseUrl();
    if (base) this.emit('stderr', `talking to ${base}, from your shell's ANTHROPIC_BASE_URL\n`);

    this.abort = new AbortController();
    const bot = this.bot ? botMode.claudeOptions(this.plugins.flatMap(viewSkills)) : {};
    // In a folder nobody has said yes to, only the person's own settings load:
    // no hooks, servers, plugins, helpers or allow rules of the project's. What
    // it refuses still counts, its CLAUDE.md is still read, and so are the
    // servers the person added for this folder in ~/.claude.json.
    const guarded = !this.trusted && !this.light && !this.bot;
    const refusals = guarded ? refusalsOf(this.cwd) : null;
    const gitOff = await gitEnv(this.cwd);
    if (guarded) this.dynamic = { ...ownLocalServers(this.cwd), ...this.dynamic };
    // A CLI this old takes its servers on its command line, so those with an
    // environment go by a file instead (handover.js).
    const delivery = mcpServersDelivery(this.cliVersion);
    const byFile = delivery === 'argv' && Object.keys(this.dynamic).length ? handOver({ mcpServers: this.dynamic }) : null;
    this.dropHandover = byFile?.done;
    const extraArgs = {
      // Asks for thinking text, which an omitted display streams none of,
      // and leaves thinking on or off to the person's settings. The SDK's
      // `thinking` option sets the display only along with a mode.
      ...(takesThinkingDisplay(this.cliVersion) && { 'thinking-display': 'summarized' }),
      ...(byFile && { 'mcp-config': byFile.file }),
    };
    // Left to itself the CLI hands Plan's calls to a classifier of its own, which
    // lets a read or a fetch through without ever asking canUseTool.
    const settings = { ...this.settings, ...bot.settings, ...(refusals && { permissions: refusals }), useAutoModeDuringPlan: false };
    this.query = sdk.query({
      prompt: this.#input(),
      options: {
        cwd: this.cwd,
        abortController: this.abort,
        includePartialMessages: true,
        // Without this a subagent is a black box: only its tool calls come
        // through, never what it was thinking or what it concluded.
        forwardSubagentText: true,
        settingSources: bot.settingSources || (this.light ? [] : guarded ? ['user'] : ['user', 'project', 'local']),
        ...(guarded ? { additionalDirectories: [this.cwd] } : {}),
        ...(bot.strictMcpConfig ? { strictMcpConfig: true, skills: bot.skills } : {}),
        // Claude's built-in tools are about 17k tokens of every prompt; a light
        // teammate keeps the ones for reading and asking. Conn's own tools
        // come through its MCP server either way.
        tools: this.light ? LIGHT_TOOLS : FULL_TOOLS,
        // Launched from a desktop launcher the app has a bare environment: every
        // MCP server configured as a plain command name fails to start, and a
        // key exported in an rc file is nowhere to be found. See shell-env.js.
        // CLAUDE_CODE_ENABLE_TASKS=0 makes the plan tool TodoWrite rather than
        // TaskCreate and the rest, since TodoWrite is what Conn's plan list reads.
        env: { ...shellEnv.env(), ...this.env, ...gitOff, CLAUDE_CODE_ENABLE_TASKS: '0', ...(guarded && { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' }), ...bot.env },
        mcpServers: byFile ? (this.preview ? { preview: this.preview } : {}) : this.#servers(),
        mcpServersDelivery: delivery,
        systemPrompt: { type: 'preset', preset: 'claude_code', ...(this.#appended() ? { append: this.#appended() } : {}) },
        permissionMode: this.permissionMode,
        settings,
        settingsDelivery: settingsDelivery(this.cliVersion),
        // Off, an MCP server that asks the person something is turned away.
        onElicitation: (request, { signal } = {}) => this.elicit(request, signal),
        ...(this.suggest ? { promptSuggestions: true } : {}),
        ...(this.plugins.length ? { plugins: this.plugins } : {}),
        ...(this.model ? { model: this.model } : {}),
        // No setter for this one, so it is settled when the session starts and
        // a change means the next session rather than this one.
        ...(this.effort ? { effort: this.effort } : {}),
        ...(Object.keys(extraArgs).length ? { extraArgs } : {}),
        canUseTool: (name, input, opts) => this.canUse(name, input, opts),
        // Continue an earlier session in place. forkSession stays off so the
        // transcript keeps one id and one file on disk.
        ...(this.resume ? { resume: this.resume, forkSession: false } : {}),
        enableFileCheckpointing: true,
        stderr: (d) => this.emit('stderr', d),
        pathToClaudeCodeExecutable: bin,
      },
    });

    this.#pump();
    return this;
  }

  // What goes on the end of the CLI's own system prompt: the browser notes
  // when there is a browser to drive, then the teammate's instructions.
  #appended() {
    return [this.preview ? INSTRUCTIONS : '', this.instructions].filter(Boolean).join('\n\n');
  }

  /**
   * The browser tools as the SDK takes them, kept apart from #boot so a check
   * can call the handlers without a CLI behind them. A session with nothing to
   * invoke has no preview to drive, so it is not offered the browser tools.
   */
  browserHandlers(z) {
    if (!this.invoke) return [];
    const table = browserTools(z);
    // Reading this chat's earlier items, which a handoff names by id. Main
    // knows which chat this session is, so nothing the agent passes can name
    // another.
    const thread = {
      name: threadTool.NAME,
      description: threadTool.DESCRIPTION,
      schema: threadTool.schema(z),
      alwaysLoad: false,
      handler: async (args, extra) => {
        const actor = await this.#actorFor(extra);
        try {
          const { result } = await this.invoke('thread_read', args, actor, { report: true });
          return { content: [{ type: 'text', text: String(result ?? '') }] };
        } catch (e) {
          return { content: [{ type: 'text', text: `error: ${e.message}` }], isError: true };
        }
      },
    };
    // A message to another teammate. Main knows which chat is sending, so
    // nothing the agent passes can send as someone else; a refusal comes
    // back as an error whose text starts "Not sent:".
    const team = this.team ? [{
      name: teamTool.NAME,
      description: teamTool.DESCRIPTION,
      schema: teamTool.schema(z),
      alwaysLoad: true,
      handler: async (args, extra) => {
        const actor = await this.#actorFor(extra);
        try {
          const { result } = await this.invoke(teamTool.ROUTE, args, actor, { report: true });
          return { content: [{ type: 'text', text: String(result?.text ?? '') }], ...(result?.isError && { isError: true }) };
        } catch (e) {
          return { content: [{ type: 'text', text: teamTool.notSent(e.message) }], isError: true };
        }
      },
    }] : [];
    // A teammate's own routines. Main knows which teammate from the chat, so
    // nothing passed here reaches another's; a refusal starts "Not saved:".
    const routines = this.routines ? routineTools.NAMES.map((name) => ({
      name,
      description: routineTools.DESCRIPTIONS[name],
      schema: routineTools.schema(name, z),
      alwaysLoad: true,
      handler: async (args, extra) => {
        const actor = await this.#actorFor(extra);
        try {
          const { result } = await this.invoke(name, args, actor, { report: true });
          return { content: [{ type: 'text', text: String(result?.text ?? '') }], ...(result?.isError && { isError: true }) };
        } catch (e) {
          return { content: [{ type: 'text', text: routineTools.notSaved(e.message) }], isError: true };
        }
      },
    })) : [];
    // A teammate's own notes. Main knows which teammate from the chat; the
    // call's id rides along so the note can name the row it was saved from.
    // remember is always loaded, so a session with tool search on need not
    // find it; the rest load on demand.
    const memory = this.memory ? memoryTools.NAMES.map((name) => ({
      name,
      description: memoryTools.DESCRIPTIONS[name],
      schema: memoryTools.schema(name, z),
      alwaysLoad: name === memoryTools.REMEMBER,
      handler: async (args, extra) => {
        const actor = await this.#actorFor(extra);
        try {
          const { result } = await this.invoke(name, args, actor, { report: true, toolUseId: extra?._meta?.['claudecode/toolUseId'] || null });
          return { content: [{ type: 'text', text: String(result?.text ?? '') }], ...(result?.isError && { isError: true }) };
        } catch (e) {
          return { content: [{ type: 'text', text: memoryTools.notSaved(e.message) }], isError: true };
        }
      },
    })) : [];
    // Conn skills (phase 6), from Conn's library. read_skill is always
    // loaded, since the skills note tells the teammate to read a skill before
    // following it, and a session with tool search on should not have to go
    // looking for it first; the other two load on demand.
    const skills = this.skills ? skillTools.NAMES.filter((name) => name !== skillTools.SAVE || this.skills.save).map((name) => ({
      name,
      description: skillTools.DESCRIPTIONS[name],
      schema: skillTools.schema(name, z),
      alwaysLoad: name === skillTools.READ,
      handler: async (args, extra) => {
        const actor = await this.#actorFor(extra);
        try {
          const { result } = await this.invoke(name, args, actor, { report: true, toolUseId: extra?._meta?.['claudecode/toolUseId'] || null });
          return { content: [{ type: 'text', text: String(result?.text ?? '') }], ...(result?.isError && { isError: true }) };
        } catch (e) {
          return { content: [{ type: 'text', text: skillTools.notSaved(e.message) }], isError: true };
        }
      },
    })) : [];
    const vaultTools = this.vault ? vaultTool.table(z).map(([name, description, schema]) => ({
      name, description, schema, alwaysLoad: this.vault === 'loaded',
      handler: async (args, extra) => {
        try {
          const { result } = await this.invoke(name, args, null, { report: true, signal: extra?.signal });
          return { content: [{ type: 'text', text: result }] };
        } catch (err) {
          return { content: [{ type: 'text', text: err.message }], isError: true };
        }
      },
    })) : [];
    const appReads = [this.github && githubTool, this.gmail && gmailTool].filter(Boolean).map((tool) => ({
      name: tool.NAME,
      description: tool.DESCRIPTION,
      schema: tool.schema(z),
      alwaysLoad: true,
      handler: async (args, extra) => {
        try {
          const { result } = await this.invoke(tool.NAME, args, null, { report: true, signal: extra?.signal });
          return { content: [{ type: 'text', text: result }] };
        } catch (err) {
          return { content: [{ type: 'text', text: err.message }], isError: true };
        }
      },
    }));
    // The history tools (phase 5b). search_history and read_history are
    // always loaded: reading the passage a search found is the next step, and
    // having to find its schema first cost a failed call. work loads on demand.
    const recall = this.recall ? recallTools.NAMES.map((name) => ({
      name,
      description: recallTools.DESCRIPTIONS[name],
      schema: recallTools.schema(name, z),
      alwaysLoad: name === recallTools.SEARCH || name === recallTools.READ,
      handler: async (args, extra) => {
        const actor = await this.#actorFor(extra);
        try {
          const { result } = await this.invoke(name, args, actor, { report: true, toolUseId: extra?._meta?.['claudecode/toolUseId'] || null });
          return { content: [{ type: 'text', text: String(result?.text ?? '') }], ...(result?.isError && { isError: true }) };
        } catch (e) {
          return { content: [{ type: 'text', text: `Not available: ${e.message}` }], isError: true };
        }
      },
    })) : [];
    // The messenger (phase 6c). The call's id rides along so the card can be
    // found again from the transcript. Both are always loaded: the notes tell
    // the teammate to use them, and searching for them first costs a call.
    const own = (name, description, schemaOf, refuse, alwaysLoad) => ({
      name,
      description,
      schema: schemaOf(z),
      alwaysLoad,
      handler: async (args, extra) => {
        const actor = await this.#actorFor(extra);
        try {
          const { result } = await this.invoke(name, args, actor, { report: true, toolUseId: extra?._meta?.['claudecode/toolUseId'] || null });
          return { content: [{ type: 'text', text: String(result?.text ?? '') }], ...(result?.isError && { isError: true }) };
        } catch (e) {
          return { content: [{ type: 'text', text: refuse(e.message) }], isError: true };
        }
      },
    });
    const actions = this.actions ? [own(actionTools.NAME, actionTools.DESCRIPTION, actionTools.schema, actionTools.notShown, true)] : [];
    const hire = this.hire ? hireTools.NAMES.map((name) => own(name, hireTools.DESCRIPTIONS[name], hireTools.SCHEMAS[name], (said) => (hireTools.isRefusal(said) ? said : hireTools.refusalFor(name)(said)), true)) : [];
    const work = this.work ? workTools.NAMES.map((name) => own(name, workTools.DESCRIPTIONS[name], (zz) => workTools.schema(name, zz), workTools.notStarted, name === workTools.START)) : [];
    return [...table.map((t) => ({
      name: t.name,
      description: t.description,
      schema: t.schema,
      alwaysLoad: ALWAYS_LOADED.has(t.name),
      handler: async (args, extra) => {
        // Read before the wait below, or a Stop during it is missed.
        const halt = this.halt.signal;
        const actor = await this.#actorFor(extra);
        if (t.format === 'batch') return this.#batch(args, extra, actor, z, halt);
        const route = t.route ? t.route(args) : t.bridgeTool;
        const mapped = t.map ? t.map(args) : args;
        const { result, caused } = await this.invoke(route, mapped, actor, { report: true });
        return toolContent(t, result, fs.readFileSync, { args, caused });
      },
    })), thread, ...team, ...routines, ...hire, ...memory, ...skills, ...recall, ...actions, ...work, ...appReads, ...vaultTools];
  }

  // The CLI asked about the batch as a whole, and decide() let it through
  // because a batch does nothing by itself. Each step is asked here instead,
  // as the CLI would have asked about it called alone, before it runs. A step
  // one of the CLI's PreToolUse hooks watches, or that a skill's list or the
  // calling subagent's own takes away, refuses the whole batch.
  async #batch({ actions }, extra, actor, z, halt) {
    let steps;
    try {
      // The project's own hooks and lists are not running in a session that left them out.
      const project = this.trusted ? this.cwd : null;
      const watch = hookWatch(project);
      const lists = toolLists(project, (agent) => agent === actor.type);
      steps = planBatch(actions, z, (name) => watch(`mcp__preview__${name}`), (name) => lists(`mcp__preview__${name}`));
    } catch (e) {
      return { content: [{ type: 'text', text: e.message }], isError: true };
    }
    const forId = extra?._meta?.['claudecode/toolUseId'] || null;
    const signal = extra?.signal ? AbortSignal.any([halt, extra.signal]) : halt;
    const out = await runBatch(steps, async (step, i) => {
      const refused = await this.#stepRefusal(step, actor, { id: forId, step: i + 1, total: steps.length }, signal);
      if (refused) throw Object.assign(new Error(refused), { code: 'PERMISSION_DENIED' });
      return this.invoke(step.route, step.mapped, actor, { report: true });
    }, signal);
    return batchContent(out, fs.readFileSync);
  }

  /* Null when the step may run, or why not. The CLI checks a single call's
     settings rules before canUseTool ever hears of it, and it never sees a
     step's name, so the rules are read here: a deny names the step's tool or
     its server, an ask forces a card, an allow or an earlier Always skips one.
     The mode is decide() as for any call, and its refusal is not overridden
     by an allow rule, so a step is never let through where the same call
     made alone might not be. */
  async #stepRefusal(step, actor, batch, signal) {
    const tool = `mcp__preview__${step.name}`;
    const rule = ruleFor(this.cwd, tool);
    if (rule === 'deny') return `a permission rule in your settings denies ${tool}.`;
    const { verdict, command } = this.#judge(tool, step.args);
    if (verdict.action === 'deny') return verdict.reason || 'This mode refused the action.';
    if (rule !== 'ask' && (verdict.action === 'allow' || rule === 'allow' || this.grants.has(tool))) return null;
    const answer = await this.#ask(tool, step.args, {
      reason: [verdict.reason, `step ${batch.step} of ${batch.total} in a batch`].filter(Boolean).join('; '),
      from: actor,
      toolUseID: batch.id,
      command,
      batch,
      signal,
    });
    return answer.behavior === 'allow' ? null : answer.message;
  }

  async *#input() {
    while (!this.closed) {
      if (!this.queue.length) {
        await new Promise((r) => { this.waiting = r; });
        if (this.closed) return;
      }
      const turn = this.queue.shift();
      if (turn == null) return;
      yield {
        type: 'user',
        message: { role: 'user', content: blocks(turn) },
        parent_tool_use_id: null,
        session_id: this.sessionId || '',
        origin: { kind: 'human' },
        uuid: turn.uuid,
      };
    }
  }

  async #pump() {
    try {
      for await (const msg of this.query) {
        if (msg.type === 'system' && msg.subtype === 'init') {
          // A turn the SDK starts on its own has no send behind it, only this.
          this.busy = true;
          this.sessionId = msg.session_id;
          // A resumed session comes back on whatever mode it was saved with.
          // The composer is showing ours, so put ours back rather than let the
          // two drift apart with nobody the wiser.
          if (msg.permissionMode && msg.permissionMode !== this.permissionMode) {
            this.query?.setPermissionMode(this.permissionMode)?.catch?.(() => {});
          }
          this.model = msg.model || this.model;
          // 'none' is a subscription login, whose prompt cache lives an hour
          // rather than five minutes (context-watch.js reads this).
          if (msg.apiKeySource) this.apiKeySource = msg.apiKeySource;
          this.emit('ready', {
            sessionId: msg.session_id,
            model: msg.model,
            mode: this.mode,
            tools: msg.tools?.length,
          });
          this.#dropDisabledServers();
        }
        this.#track(msg);
        if (msg.type === 'result') this.busy = false;
        this.emit('message', msg);
        const said = claudeNotice(msg);
        if (said) this.emit('message', said);
      }
    } catch (err) {
      if (!this.closed) this.emit('error', err?.message || String(err));
    } finally {
      this.busy = false;
      // The query is gone: nothing reads the queue any more and setModel has
      // nothing to talk to. Say so here rather than only in stop(), or a
      // session that died on its own still looks alive, ensureAgent hands the
      // same corpse back on every later message, and the chat stays stuck on
      // whatever model it was holding when it fell over.
      this.closed = true;
      this.dropHandover?.();
      if (this.waiting) { const w = this.waiting; this.waiting = null; w(); }
      this.emit('closed');
    }
  }

  // Everything needed to tell one agent's work from another's, kept as the
  // stream goes past. `task_started` is the only place the agent id and the
  // Agent tool_use id that spawned it appear together.
  #track(msg) {
    if (msg.type === 'system' && msg.subtype === 'task_started') {
      this.tasks.set(msg.task_id, {
        toolUseId: msg.tool_use_id || null,
        type: msg.subagent_type || msg.task_type || 'agent',
        description: msg.description || '',
      });
      if (msg.tool_use_id) this.byToolUse.set(msg.tool_use_id, msg.task_id);
      this.unfinished.add(msg.task_id);
      return;
    }
    if (msg.type === 'system' && msg.subtype === 'task_notification') {
      this.unfinished.delete(msg.task_id);
      return;
    }
    if (msg.type !== 'assistant') return;
    // A tool_use inside a subagent carries that subagent's Agent call as its
    // parent, which names the agent. On the main thread the parent is null.
    const agent = msg.parent_tool_use_id ? this.byToolUse.get(msg.parent_tool_use_id) : null;
    for (const b of msg.message?.content || []) {
      if (b?.type !== 'tool_use') continue;
      // A wake-up or a schedule lives in this process and dies with it.
      if (b.name === 'ScheduleWakeup' || b.name === 'CronCreate') this.wakes = true;
      this.#setOwner(b.id, agent || msg.parent_tool_use_id || 'main');
    }
  }

  #setOwner(toolUseId, actor) {
    if (this.owners.has(toolUseId)) return;
    this.owners.set(toolUseId, actor);
    const waiting = this.ownerWaits.get(toolUseId);
    if (waiting) { this.ownerWaits.delete(toolUseId); waiting(actor); }
  }

  // Which agent is behind this browser call. The permission callback has
  // already said so in every mode but full bypass; otherwise wait briefly for
  // the assistant message that announces the call, then give up and assume the
  // main thread rather than hold the browser hostage.
  async #actorFor(extra) {
    const id = extra?._meta?.['claudecode/toolUseId'];
    if (!id) return { id: 'main', label: 'the main thread' };
    if (!this.owners.has(id)) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => { this.ownerWaits.delete(id); resolve(); }, OWNER_WAIT);
        this.ownerWaits.set(id, () => { clearTimeout(timer); resolve(); });
      });
    }
    return this.#actor(this.owners.get(id) || 'main');
  }

  #actor(agentId) {
    const task = this.tasks.get(agentId);
    if (!task) return { id: 'main', label: 'the main thread' };
    return { id: agentId, label: task.description || task.type, type: task.type, toolUseId: task.toolUseId };
  }

  // `agentID` is the subagent's id, the same value task_started calls task_id,
  // so a permission card can say which agent is asking. `title` and
  // `displayName` are the CLI's own wording for the prompt.
  /* The SDK's mode for a composer mode. Full bypass lets the CLI pass edits
     without asking canUseTool, so a guarded chat runs it as Ask: every edit
     comes here, the guard sees it, and decide() lets through the rest. */
  #sdkMode(mode) {
    return this.guard.length && mode === 'bypass' ? SDK_MODE.ask : SDK_MODE[mode];
  }

  canUse(name, input, { suggestions, agentID, title, displayName, toolUseID } = {}) {
    if (agentID && toolUseID) this.#setOwner(toolUseID, agentID);
    const guarded = guardRefusal(this.guard, name, input, this.cwd);
    if (guarded) return Promise.resolve({ behavior: 'deny', message: guarded });
    const reach = this.reach.of(name, input, this.cwd);
    const { verdict, command } = this.#judge(name, input, reach);
    // What Always on an edit covers: the chat's folders, or that one file outside.
    const edit = /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(name) ? `edit:${reach.outside || ''}` : null;
    if (verdict.action === 'allow' || (verdict.action === 'ask' && this.grants.has(edit))) {
      return Promise.resolve({ behavior: 'allow', updatedInput: input });
    }
    if (verdict.action === 'deny') {
      return Promise.resolve({
        behavior: 'deny',
        message: verdict.reason || 'This mode refused the action.',
      });
    }
    return this.#ask(name, input, {
      suggestions, reason: verdict.reason, title, displayName, toolUseID, host: reach.host, edit, command,
      from: agentID ? this.#actor(agentID) : null,
    });
  }

  // The mode's answer, and for a dev server the command it stands for.
  #judge(name, input, reach) {
    const verdict = decide(this.mode, name, input, reach);
    return asksEachTime(name) ? launchConfig.judge(this.cwd, input?.name, this.mode, verdict) : { verdict };
  }

  // A card for the human, answered through decide(). One a stopped batch was
  // waiting on is denied, as interrupt() denies the rest. A batch step's card
  // says which step of which batch, so the transcript marks the batch's row.
  #ask(name, input, { suggestions, reason, title, displayName, toolUseID, from, batch, signal, host, edit, command }) {
    const id = `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    return new Promise((resolve) => {
      this.pending.set(id, { resolve, input, suggestions, tool: name, host, edit, command });
      signal?.addEventListener('abort', () => {
        // Withdrawn rather than answered, so the card on screen is told.
        if (this.decide(id, 'deny')) this.emit('decided', { id, decision: 'deny' });
      }, { once: true });
      this.emit('permission', {
        id, tool: name, input: command ? { ...input, command } : input, reason, title, displayName,
        agent: from && from.id !== 'main' ? from : null,
        forId: toolUseID || null,
        batch,
      });
    });
  }

  /* An MCP server asking the person something: fields to fill in, a page to
     open, or a plain yes or no. No mode answers for them, so it is always a
     card. A value the server's schema refuses brings the card back saying
     what is wrong with it. */
  async elicit({ serverName: server, message = '', mode, url, requestedSchema: schema }, signal) {
    if (signal?.aborted) return { action: 'cancel' };
    if (mode === 'url') {
      const { behavior } = await this.#ask('MCP', { server, message, url }, { title: `${server} wants to open a page in your browser`, signal });
      if (behavior !== 'allow') return { action: 'decline' };
      this.emit('open-url', url);
      return { action: 'accept' };
    }
    let problem = '';
    for (;;) {
      const form = formOf({ server, message, schema }, problem);
      if (!form) {
        const { behavior } = await this.#ask('MCP', { server, message }, { title: `${server} is asking`, signal });
        return behavior === 'allow' ? { action: 'accept', content: {} } : { action: 'decline' };
      }
      const said = await this.#ask('AskUserQuestion', form.input, { signal });
      if (said.behavior !== 'allow') return { action: 'decline' };
      const read = form.read(said.updatedInput?.answers);
      if (read.content) return { action: 'accept', content: read.content };
      problem = read.problem;
    }
  }

  // Stopping one agent rather than the whole turn, and handing a blocking one
  // to the background so the turn can carry on without it.
  async stopTask(taskId) {
    try { await this.query?.stopTask(taskId); return { ok: true }; } catch (e) {
      return { error: e?.message || String(e) };
    }
  }

  async background(toolUseId) {
    try { return { ok: await this.query?.backgroundTasks(toolUseId) }; } catch (e) {
      return { error: e?.message || String(e) };
    }
  }

  // `input` is how an answer gets back to a tool that asked for one:
  // AskUserQuestion reads its own answers off the input it is handed.
  decide(id, decision, input) {
    const entry = this.pending.get(id);
    if (!entry) return false;
    this.pending.delete(id);
    if (decision === 'always' && asksEachTime(entry.tool)) decision = 'allow';
    if (decision === 'allow' && entry.command) launchConfig.approve(this.cwd, entry.input.name, entry.command);
    const updatedInput = input && typeof input === 'object' ? input : entry.input;
    // Always on a browser tool covers that tool when a batch runs it too,
    // until the person picks another mode or removes a rule in Settings.
    if (decision === 'always' && entry.tool?.startsWith('mcp__preview__browser_')) this.grants.add(entry.tool);
    if (decision === 'allow') entry.resolve({ behavior: 'allow', updatedInput });
    else if (decision === 'always') {
      // For an edit the CLI suggests acceptEdits, in which it would also run a
      // forced rm by itself, so Conn keeps that answer.
      if (entry.edit) this.grants.add(entry.edit);
      entry.resolve({ behavior: 'allow', updatedInput, updatedPermissions: entry.suggestions?.filter((s) => s.type !== 'setMode') });
    } else entry.resolve({ behavior: 'deny', message: 'The human declined this action.' });

    // Once per website: the other cards waiting on this one are answered too.
    if (entry.host && decision !== 'deny') {
      this.reach.letOnto(entry.host);
      for (const [other, e] of [...this.pending]) {
        if (e.host === entry.host && this.decide(other, 'allow')) this.emit('decided', { id: other, decision: 'allow' });
      }
    }

    // Approving the plan is how the SDK leaves plan mode. It does not tell us,
    // so the composer would go on claiming Plan while writes sailed through.
    if (entry.tool === 'ExitPlanMode' && decision !== 'deny' && this.mode === 'plan') {
      this.mode = 'ask';
      this.permissionMode = SDK_MODE.ask;
      this.emit('mode', { mode: this.mode });
    }
    return true;
  }

  // `images` is what the human attached: base64 already, because the model can
  // only look at a picture whose bytes came with the message.
  // The turn is over but its background agents are not: they live in this
  // process, so stopping it to save memory would take them down with it.
  get working() {
    return this.busy || this.unfinished.size > 0;
  }

  // The uuid becomes the message's id in the transcript, which is what a fork
  // names to cut the conversation back to just before it.
  send(text, images) {
    this.busy = true;
    if (this.preface) { text = `${this.preface}\n\n${text}`; this.preface = null; }
    const uuid = randomUUID();
    this.queue.push({ text, images: images || [], uuid });
    if (this.waiting) { const w = this.waiting; this.waiting = null; w(); }
    return uuid;
  }

  /* Conn's compaction (phase 5b, section 8.4): the SDK runs a slash command
     sent as a prompt, and the session answers with a compact_boundary that
     says how big the chat was before and after. The CLI keeps the system
     prompt, so the essential notes survive it. */
  compact() {
    return this.send(COMPACT_PROMPT);
  }

  get canCompact() { return true; }

  /* Where the CLI will compact by itself, asked once per session at its first
     idle (a control request, no tokens): on a 1M model that is near 400k, so
     Conn acts before the CLI does rather than never. */
  async autoCompact() {
    const u = await this.contextUsage();
    if (!u || u.error) return null;
    return { threshold: Number(u.autoCompactThreshold) || 0, enabled: u.isAutoCompactEnabled !== false };
  }

  async interrupt() {
    // Same as stop(): unanswered permission prompts are a deny, not cards that
    // outlive the turn. Denied before the SDK interrupt so canUseTool promises
    // resolve instead of holding interrupt() open.
    for (const [id] of this.pending) this.decide(id, 'deny');
    this.halt.abort();
    this.halt = new AbortController();
    try { await this.query?.interrupt(); } catch {}
    this.busy = false;
  }

  // The models the logged-in account can actually use, straight from the SDK,
  // so the picker never offers something that will fail on send.
  async models() {
    try { return await this.query?.supportedModels() ?? []; } catch { return []; }
  }

  async setModel(model) {
    // Swallowing this is how someone ends up watching the picker say one name
    // while the session runs on another. There is no session before the first
    // send, and that case is not a failure: query is undefined and the choice
    // is simply kept for start().
    try {
      await this.query?.setModel(model || undefined);
      this.model = model || null;
    } catch (e) {
      this.emit('error', `could not switch to ${model}: ${e?.message || e}`);
    }
    return this.model;
  }

  // Servers the user switched off that live in ~/.claude.json or a plugin: no
  // settings key rejects those, so the running session is told to drop them.
  async #dropDisabledServers() {
    for (const name of this.mcpOff) {
      try { await this.query?.toggleMcpServer(name, false); } catch {}
    }
  }

  // Every slash command the session knows, which is the disk listing plus the
  // ones the CLI ships with.
  async commands() {
    try { return await this.query?.supportedCommands() ?? []; } catch { return []; }
  }

  async mcpStatus() {
    try { return await this.query?.mcpServerStatus() ?? []; } catch { return []; }
  }

  // What /context prints, as data rather than a markdown table: how the window
  // is spent, by category. Only a live session knows it, so a parked chat has
  // none and the panel falls back to the level without the composition.
  async contextUsage() {
    if (!this.query) return { error: "this chat has no live session" };
    try {
      return await this.query.getContextUsage() ?? null;
    } catch (e) {
      // Swallowing this once cost an afternoon of guessing why the panel was
      // blank. Whatever went wrong, say so where it can be read.
      return { error: e?.message || String(e) };
    }
  }

  async #live() {
    if (!this.starting) return null;
    try { await this.starting; } catch { return null; }
    return this.closed ? null : this.query;
  }

  async editsSince(uuid) {
    const q = await this.#live();
    if (!q) return { error: 'this chat has no live session' };
    if (this.working) return { error: 'this chat is still working' };
    try {
      return this.#editsFrom(await q.rewindFiles(uuid, { dryRun: true }));
    } catch (e) {
      return { error: e?.message || String(e) };
    }
  }

  async undoEdits(uuid) {
    const seen = await this.editsSince(uuid);
    if (seen.error) return seen;
    if (!seen.files.length) return { files: [], skipped: 0 };
    if (this.working || this.closed) return { error: 'this chat is still working' };
    try {
      const res = await this.query.rewindFiles(uuid);
      // Only the real rewind counts the links it refused to write through. The
      // dry run listed them as files like any other.
      return res?.canRewind
        ? { files: seen.files, skipped: res.skippedLinks || 0 }
        : { error: res?.error || 'the CLI would not undo these edits' };
    } catch (e) {
      return { error: e?.message || String(e) };
    }
  }

  #editsFrom(res) {
    if (!res?.canRewind) return { error: res?.error || 'cannot undo' };
    const files = (res.filesChanged || []).map((f) => {
      const r = path.relative(this.cwd, f);
      return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : f;
    });
    return { files, insertions: res.insertions || 0, deletions: res.deletions || 0 };
  }

  // What /usage shows: session totals, and on a subscription the share of the
  // five-hour and weekly windows already spent. The SDK marks this one
  // experimental in its own name, so a CLI without it just answers null.
  async planUsage() {
    try {
      const fn = this.query?.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
      return typeof fn === 'function' ? await fn.call(this.query) : null;
    } catch (e) { return { error: e?.message || String(e) }; }
  }

  async toggleMcp(name, enabled) {
    this.mcpOff = enabled ? this.mcpOff.filter((n) => n !== name) : [...new Set([...this.mcpOff, name])];
    try { await this.query?.toggleMcpServer(name, enabled); return { ok: true }; } catch (e) {
      return { error: e?.message || String(e) };
    }
  }

  async reconnectMcp(name) {
    try { await this.query?.reconnectMcpServer(name); return { ok: true }; } catch (e) {
      return { error: e?.message || String(e) };
    }
  }

  // A server added to a config file mid-chat is invisible to the CLI, which
  // read those files at startup. Adding it dynamically as well means it works
  // in this chat too, and the next one picks the same server up from disk.
  //
  // setMcpServers replaces the whole dynamic set, so the preview tools have to
  // ride along in every call or the browser disappears from the session.
  #servers() {
    return this.preview ? { preview: this.preview, ...this.dynamic } : { ...this.dynamic };
  }

  async #syncDynamic() {
    if (!this.query) return { error: 'no session' };
    try {
      const res = await this.query.setMcpServers(this.#servers());
      const failed = Object.entries(res?.errors || {}).filter(([n]) => n !== 'preview');
      return failed.length ? { error: failed.map(([n, m]) => `${n}: ${m}`).join('; ') } : { ok: true };
    } catch (e) {
      return { error: e?.message || String(e) };
    }
  }

  async addMcpServer(name, config) {
    this.dynamic[name] = config;
    return this.#syncDynamic();
  }

  async removeMcpServer(name) {
    delete this.dynamic[name];
    const res = await this.#syncDynamic();
    // Config-loaded servers are not part of the dynamic set, so removing the
    // entry does nothing for them; switching it off is what the session hears.
    try { await this.query?.toggleMcpServer(name, false); } catch {}
    return res;
  }

  // The account's cloud connectors are fetched by the CLI at startup, so the
  // switch really lands on the next chat; a session already holding them open
  // is told to drop them so the two views agree.
  async setConnectors(on, off) {
    if (Array.isArray(off)) this.mcpOff = off;
    try {
      await this.query?.applyFlagSettings({ disableClaudeAiConnectors: on ? null : true });
    } catch { /* an older CLI simply keeps them until the next chat */ }
    if (!on) await this.#dropDisabledServers();
    return { ok: true };
  }

  // Skills come and go through the settings layer, which can be re-merged
  // without restarting the session.
  async setSkillOverrides(overrides) {
    try {
      await this.query?.applyFlagSettings({ skillOverrides: Object.keys(overrides).length ? overrides : null });
      return { ok: true };
    } catch (e) {
      return { error: e?.message || String(e) };
    }
  }

  // Takes one of the four composer modes, not one of the SDK's own names.
  async setMode(mode) {
    if (!isMode(mode)) return this.mode;
    this.mode = mode;
    this.grants.clear();
    this.permissionMode = this.#sdkMode(mode);
    this.preface = null;
    try { await this.query?.setPermissionMode(this.permissionMode); } catch {}
    return this.mode;
  }

  stop() {
    this.closed = true;
    for (const [id] of this.pending) this.decide(id, 'deny');
    this.halt.abort();
    if (this.waiting) { const w = this.waiting; this.waiting = null; w(); }
    try { this.abort?.abort(); } catch {}
  }
}

// Pictures go ahead of the words. The models read a prompt that refers back to
// an image it has already seen more reliably than one that arrives first.
function blocks({ text, images }) {
  return [
    ...images.map((img) => ({
      type: 'image',
      source: { type: 'base64', media_type: img.media, data: img.data },
    })),
    { type: 'text', text },
  ];
}

module.exports = { AgentSession, COMPACT_PROMPT };
