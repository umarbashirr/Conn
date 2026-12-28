// What a permission card can show of the call it is asking about, beyond the
// one-line summary. null means the summary line is all there is. An edit whose
// call row is on screen already shows its diff there, open, so the card does
// not repeat it; a subagent's edit has no row in this transcript and does.
import { editHunks } from './diff.js';
import { sentence } from '../../../shared/routine.js';

const runsOn = (x) => [x.agent, x.model, x.effort && `${x.effort} effort`, x.mode && `${x.mode} mode`].filter(Boolean).join(' · ');
const said = (v) => typeof v === 'string';
const projectLines = (list) => (Array.isArray(list) ? list : []).filter((p) => p && said(p.project))
  .map((p) => `Project ${p.project}${runsOn(p) ? `: ${runsOn(p)}` : ''}`);

// `tool` is the call's whole name, which says whose it is.
export function permPreview(label, input = {}, { rowShown = false, tool = '' } = {}) {
  if (/^mcp__(?!conn__|preview__)/.test(tool)) {
    return Object.keys(input).length ? { kind: 'input', text: JSON.stringify(input, null, 2) } : null;
  }
  if (label === 'browser_evaluate') return said(input.code) && input.code ? { kind: 'input', text: input.code } : null;
  if (/^(Bash|PowerShell|Monitor)$/.test(label)) {
    return typeof input.command === 'string' && input.command
      ? { kind: 'command', command: input.command, description: input.description || '' }
      : null;
  }
  if (label === 'browser_preview_start' && input.command) {
    return { kind: 'command', command: input.command, description: `Starts ${input.name} from .claude/launch.json` };
  }
  // A routine a teammate wants to set up or change: its schedule in words and
  // the first line of what it will be asked, since it runs with nobody there.
  if (label === 'create_routine' || label === 'update_routine') {
    const lines = [
      input.name && `${input.name}${input.schedule ? `, ${sentence(input.schedule).replace(/^./, (c) => c.toLowerCase())}` : ''}`,
      typeof input.prompt === 'string' && input.prompt.trim() && input.prompt.trim().split('\n')[0],
      input.delete === true && 'Delete it',
      input.on === false && 'Turn it off',
    ].filter(Boolean);
    return lines.length ? { kind: 'command', command: lines.join('\n'), description: 'A routine runs at set times in this teammate\'s chat, while you may be away' } : null;
  }
  // A teammate the lead wants to add: who, on what, and the start of their
  // instructions, since they can act once they are on the team.
  if (label === 'create_teammate') {
    const lines = [
      [input.name, input.role].filter(Boolean).join(', '),
      runsOn(input),
      input.folder && `Folder ${input.folder}`,
      ...projectLines(input.projects),
      said(input.instructions) && input.instructions.trim() && input.instructions.trim().split('\n')[0],
    ].filter(Boolean);
    return lines.length ? { kind: 'command', command: lines.join('\n'), description: 'A new teammate on your team, who you and the lead can message' } : null;
  }
  // A change to a teammate: everything it sets, and new instructions whole,
  // since they replace the ones it has.
  if (label === 'edit_teammate') {
    const lines = [
      said(input.name) && `New name: ${input.name}`,
      said(input.role) && `Role: ${input.role || 'none'}`,
      runsOn(input),
      input.folder && `Folder ${input.folder}`,
      ...projectLines(input.projects),
      ...(Array.isArray(input.remove_projects) ? input.remove_projects : []).map((p) => `Take away project ${p}`),
      said(input.instructions) && `New instructions:\n${input.instructions.trim() || 'none'}`,
    ].filter(Boolean);
    return lines.length ? { kind: 'command', command: lines.join('\n'), description: 'Changes this teammate. The rest of its setup stays' } : null;
  }
  // Project work in a freer mode: the whole task, since the session acts on it.
  if (label === 'start_project_work') {
    return typeof input.task === 'string' && input.task.trim()
      ? { kind: 'command', command: input.task.trim(), description: 'A separate session in the project does this, in the mode above' }
      : null;
  }
  // A message to a teammate in a freer mode: all of it, for the same reason.
  if (label === 'message_teammate') {
    return typeof input.text === 'string' && input.text.trim()
      ? { kind: 'command', command: input.text.trim(), description: 'The teammate acts on this in its own mode' }
      : null;
  }
  if (rowShown) return null;
  const hunks = editHunks(label, input);
  if (!hunks?.length) return null;
  const files = Array.isArray(input.files) && input.files.length ? input.files : null;
  return { kind: 'diff', hunks, files };
}
