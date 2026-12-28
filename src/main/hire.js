'use strict';
/* create_teammate and edit_teammate from the lead's chat
   (shared/hire-tool.js). Main hands in
   the team, what is installed and its models, so this reads nothing of its
   own and every refusal is in words the lead can act on: the agents and
   models it names are the ones this computer has. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../shared/hire-tool');
const { INSTRUCTIONS_MAX, isAbsolute, folderName } = require('../shared/teammate');

// "Claude Opus 5.5", "opus-5.5" and "opus 5.5" are the same model.
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const short = (dir) => String(dir || '').replace(os.homedir(), '~');

/* The model a name stands for among one agent's models: by id, by the id an
   alias resolves to, by its shown name, else the one model whose name ends
   with what was asked ("opus 5.5" for "Claude Opus 5.5"). Null when none or
   more than one fits. */
function matchModel(models, want) {
  const w = squash(want);
  if (!w) return null;
  const exact = models.find((m) => squash(m.value) === w || squash(m.resolved) === w || squash(m.displayName) === w);
  if (exact) return exact;
  const ends = models.filter((m) => squash(m.displayName).endsWith(w) || squash(m.value).endsWith(w));
  return ends.length === 1 ? ends[0] : null;
}

// A refusal on its way out of the helpers below; call() says it.
class No extends Error {}
const no = (why) => { throw new No(why); };

const word = (v) => (typeof v === 'string' ? v.trim() : '');
const isDirectory = (dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
const expand = (dir) => (/^~(?=$|[\\/])/.test(dir) ? os.homedir() + dir.slice(1) : dir);
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * @param {object} deps
 * @param {{ list(): object[], create(input: object): object, update(id: string, input: object): object }} deps.teammates
 * @param {() => { id: string, installed: boolean }[]} deps.agents What is installed.
 * @param {() => { value: string, displayName?: string, resolved?: string, provider: string }[]} deps.models
 * @param {(id: string) => string} deps.labelOf An agent's name, as "Claude".
 * @param {(name: string) => string} deps.ownFolder A new teammate's own folder, made if missing.
 * @param {() => string[]} [deps.folders] The folders the person has opened, which a project may be named after.
 * @param {(ask: { chat: string, args: object, who: string }) => Promise<boolean>} [deps.confirm] Puts a change to the person.
 * @param {(dir: string) => boolean} [deps.isDir]
 */
function createHire({ teammates, agents, models, labelOf, ownFolder, folders = () => [], confirm = async () => false, isDir = isDirectory }) {
  function agentOf(want) {
    const all = agents();
    const installed = all.filter((x) => x.installed).map((x) => x.id);
    const id = want.toLowerCase();
    if (!all.some((x) => x.id === id)) no(T.REFUSE.agent(want, installed));
    if (!installed.includes(id)) no(T.REFUSE.notInstalled(labelOf(id), installed));
    return id;
  }

  const modelsOf = (agent) => models().filter((m) => (m.provider || 'claude') === agent && m.value !== 'default');
  function modelOf(agent, want) {
    const own = modelsOf(agent);
    const hit = matchModel(own, want);
    // An agent that lists nothing yet cannot be checked; its own CLI says
    // when the chat starts whether it knows the name.
    if (!hit && own.length) no(T.REFUSE.model(want, labelOf(agent), own.map((m) => (m.displayName && m.displayName !== m.value ? `${m.value} (${m.displayName})` : m.value))));
    return hit ? hit.value : want;
  }
  const modelLabel = (agent, model) => (model ? modelsOf(agent).find((m) => m.value === model)?.displayName || model : '');

  const effortOf = (want) => (T.EFFORTS.includes(want.toLowerCase()) ? want.toLowerCase() : no(T.REFUSE.effort(want)));
  // Full bypass is the person's to give, on a teammate and on a project.
  const modeOf = (want) => (T.MODES.includes(want.toLowerCase()) ? want.toLowerCase() : no(T.REFUSE.mode(want)));
  const isDefault = (want) => want.toLowerCase() === T.DEFAULT;

  function folderOf(want) {
    const dir = expand(want);
    if (!isAbsolute(dir) || !isDir(dir)) no(T.REFUSE.noFolder(want));
    return path.resolve(dir);
  }

  /* The folder a project's name stands for: one the teammate has, else one the
     person has opened or gave another teammate. Two folders of one name are
     never guessed between. */
  function projectOf(want, had) {
    if (isAbsolute(expand(want))) {
      const dir = folderOf(want);
      return had.find((p) => p.dir === dir) || { dir, name: folderName(dir) || dir };
    }
    const mine = had.find((p) => same(p.name, want)) || had.find((p) => same(folderName(p.dir), want));
    if (mine) return mine;
    const known = [];
    for (const p of [...folders().map((dir) => ({ dir, name: folderName(dir) })), ...teammates.list().flatMap((t) => (t.projects || []).map(({ dir, name }) => ({ dir, name })))]) {
      if (!known.some((k) => k.dir === p.dir && same(k.name, p.name))) known.push(p);
    }
    const hits = known.filter((p) => same(p.name, want) || same(folderName(p.dir), want));
    const dirs = [...new Set(hits.map((p) => p.dir))];
    if (dirs.length > 1) no(T.REFUSE.whichProject(want, dirs));
    if (!dirs.length) no(T.REFUSE.project(want, known.filter((p, i) => known.findIndex((k) => k.dir === p.dir) === i).slice(0, 12)));
    return { dir: dirs[0], name: hits[0].name };
  }

  /* The projects after the call: `had` with each named one added or changed.
     What a project does not say it takes from the teammate, which runs on
     `provider`. */
  function projectsOf(had, asked, provider) {
    const list = had.map((p) => ({ ...p }));
    for (const raw of Array.isArray(asked) ? asked : []) {
      const a = typeof raw === 'string' ? { project: raw } : raw || {};
      const want = word(a.project);
      if (!want) no(T.REFUSE.noProjectName());
      const p = projectOf(want, list);
      if (!list.includes(p)) list.push(p);
      const [agent, model, effort, mode] = [a.agent, a.model, a.effort, a.mode].map(word);
      const before = p.provider || provider;
      if (agent && isDefault(agent)) delete p.provider;
      else if (agent) p.provider = agentOf(agent);
      const runs = p.provider || provider;
      // A model and its effort belong to the agent they were picked for.
      if (runs !== before) { delete p.model; delete p.effort; }
      if (model) { if (isDefault(model)) delete p.model; else p.model = modelOf(runs, model); }
      if (effort) { if (isDefault(effort)) delete p.effort; else p.effort = effortOf(effort); }
      if (mode) { if (isDefault(mode)) delete p.mode; else p.mode = modeOf(mode); }
    }
    return list;
  }

  // A teammate as the results name it.
  const shown = (t) => ({
    teammate: t,
    on: { agent: labelOf(t.provider), model: modelLabel(t.provider, t.model) || 'default model' },
    folder: short(t.dir),
    projects: (t.projects || []).map((p) => ({ ...p, on: { agent: p.provider ? labelOf(p.provider) : '', model: modelLabel(p.provider || t.provider, p.model) } })),
  });

  function add(mate, a) {
    const provider = word(a.agent) ? agentOf(word(a.agent)) : agentOf(mate.provider || 'claude');
    const model = word(a.model) && !isDefault(word(a.model)) ? modelOf(provider, word(a.model)) : '';
    const effort = word(a.effort) ? effortOf(word(a.effort)) : '';
    const mode = word(a.mode) ? modeOf(word(a.mode)) : 'ask';
    const projects = projectsOf([], a.projects, provider);
    // No folder named: a folder of its own, never the lead's, so what it
    // saves does not land in the lead's project.
    const dir = word(a.folder) ? folderOf(word(a.folder)) : word(a.name) ? ownFolder(word(a.name)) : '';
    const teammate = teammates.create({
      name: a.name,
      role: typeof a.role === 'string' ? a.role : '',
      instructions: typeof a.instructions === 'string' ? a.instructions : '',
      provider,
      model,
      effort,
      mode,
      dir,
      projects,
      lead: false,
    });
    return T.addedText(shown(teammate));
  }

  async function edit(mate, a, { chat, mode: chatMode }) {
    const team = teammates.list();
    const want = word(a.teammate);
    const t = team.find((x) => x.id === want || same(x.name, want));
    if (!t) no(T.REFUSE.who(want, team.map((x) => x.name)));
    if (T.editReads(a)) return T.readText(shown(t));

    const next = {};
    for (const key of ['name', 'role', 'instructions']) if (typeof a[key] === 'string') next[key] = a[key];
    // Saving would cut it short, and the end of instructions is where the
    // rules tend to be.
    if (next.instructions && Array.from(next.instructions).length > INSTRUCTIONS_MAX) no(T.REFUSE.long('instructions', INSTRUCTIONS_MAX));
    const provider = word(a.agent) ? agentOf(word(a.agent)) : t.provider;
    if (provider !== t.provider) Object.assign(next, { provider, model: '', effort: '' });
    if (word(a.model)) next.model = isDefault(word(a.model)) ? '' : modelOf(provider, word(a.model));
    if (word(a.effort)) next.effort = isDefault(word(a.effort)) ? '' : effortOf(word(a.effort));
    if (word(a.mode)) next.mode = modeOf(word(a.mode));
    if (word(a.folder)) next.dir = folderOf(word(a.folder));

    let projects = t.projects || [];
    for (const raw of Array.isArray(a.remove_projects) ? a.remove_projects : []) {
      const gone = projects.find((p) => same(p.name, raw)) || projects.find((p) => p.dir === expand(word(raw)) || same(folderName(p.dir), raw));
      if (!gone) no(T.REFUSE.notTheirs(raw, t.name, projects.map((p) => p.name)));
      projects = projects.filter((p) => p !== gone);
    }
    // A project that named a model and no agent meant one of the old agent's.
    if (provider !== t.provider) projects = projects.map((p) => (p.provider ? p : { dir: p.dir, name: p.name, ...(p.mode && { mode: p.mode }) }));
    next.projects = projectsOf(projects, a.projects, provider);

    /* What this teammate is told next runs with no questions, so the person
       allows it themselves. Auto shows no card of its own, and neither does
       Ask once Always was clicked on one. */
    const free = [t.mode, ...(t.projects || []).map((p) => p.mode)].includes('bypass');
    if (free && chatMode !== 'bypass' && !await confirm({ chat, args: a, who: t.name })) no(T.REFUSE.declined(t.name));
    return T.changedText(shown(teammates.update(t.id, next)));
  }

  async function call({ tool = T.NAME, chat = null, mate, mode = 'ask', origin = 'person', args }) {
    const a = args && typeof args === 'object' ? args : {};
    try {
      if (!mate) no(T.REFUSE.notTeammate());
      if (!mate.lead && !mate.hires) no(T.REFUSE.notLead());
      if (origin !== 'person') no(T.REFUSE.notPerson());
      return { text: tool === T.EDIT ? await edit(mate, a, { chat, mode }) : add(mate, a), isError: false };
    } catch (e) {
      // The team's own refusals (a name taken, a list too long) read the same.
      return { text: T.refusalFor(tool)(e.message), isError: true };
    }
  }

  return { call };
}

module.exports = { createHire, matchModel };
