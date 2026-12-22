/* The Background tab: everything this chat has working on the side, in one
   place. Its subagents and the shells it started with run_in_background,
   still running ones first, and what the chosen one did: an agent's
   transcript, or a shell's command and output.

   The list is on top and the detail fills the rest, the same split as the
   Changes view. With nothing chosen the first row shows, which is the one
   most likely still going.

   A finished agent's transcript stays for as long as the chat does. Reading
   what an agent did after it failed is most of the reason to open one. A
   shell's output is the file Claude Code writes for it, read again every
   second while the shell runs. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BotIcon, LayersIcon, SquareIcon, SquareTerminalIcon } from 'lucide-react';

import { Conversation, ConversationContent, ConversationScrollButton } from '@/components/ai-elements/conversation';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { AgentActions, AgentMeta } from '@/components/agent-row';
import { SubagentGlyph } from '@/components/subagent-glyph';
import { SubagentStream, useSubagentTranscript } from '@/components/subagent-stream';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { activityOf, isLive, isShell, nameOf, shellOutputFile, statusOf } from '@/lib/subagents';
import { toolText } from '@/lib/tools';
import { cn } from '@/lib/utils';
import { Items } from '../App';
import { onProject, project } from '../../project.js';
import { agentsState, getAgentsVersion, selectAgent, subscribeAgents } from './agents-store';
import { useLayout } from './Shell';
import { activeKind, subscribeTabs } from './tabs-store';

// Whether this tab is the one on screen, asked the way FilesView asks.
const subscribeTop = (fn) => {
  const offTabs = subscribeTabs(fn);
  const offFocus = onProject(fn);
  return () => { offTabs(); offFocus(); };
};
const onTop = () => activeKind(project.focused) === 'agents';

const Kind = ({ item, className }) => {
  const Icon = isShell(item) ? SquareTerminalIcon : BotIcon;
  return <Icon className={cn('size-3.5 shrink-0 text-muted-foreground', className)} />;
};

// How many are going, and Stop all for the ones that can be stopped.
function Head({ jobs, agent }) {
  const live = jobs.filter(isLive);
  const stoppable = live.filter((j) => j.taskId);
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-[13px]">
      <span className="flex-1 text-muted-foreground">
        {live.length ? `${live.length} running` : 'Nothing running'}
        {jobs.length > live.length && <span className="text-muted-foreground/70"> · {jobs.length - live.length} finished</span>}
      </span>
      {stoppable.length > 0 && (
        <Button variant="ghost" size="xs" data-slot="background-stop-all" title="Stop every agent and shell still running" onClick={() => stoppable.forEach(agent.stopAgent)}>
          Stop all
        </Button>
      )}
    </div>
  );
}

function JobList({ jobs, current }) {
  return (
    <div className="max-h-[35%] shrink-0 overflow-y-auto border-b p-1.5">
      {jobs.map((a) => (
        <button
          key={a.id}
          type="button"
          data-background-job={a.id}
          data-job-kind={isShell(a) ? 'shell' : 'agent'}
          data-state={statusOf(a)}
          onClick={() => selectAgent(a.id)}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] hover:bg-secondary/60',
            a.id === current?.id && 'bg-secondary',
          )}>
          <SubagentGlyph item={a} />
          <Kind item={a} />
          <span className={cn('min-w-0 flex-1 truncate', statusOf(a) === 'error' && 'text-destructive', isShell(a) && 'font-mono text-[12px]')}>
            {nameOf(a)}
          </span>
          <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-muted-foreground/75">
            <AgentMeta item={a} />
          </span>
        </button>
      ))}
    </div>
  );
}

function AgentDetail({ item, agent }) {
  const under = activityOf(item);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-start gap-2 border-b px-3 py-2">
        <SubagentGlyph item={item} className="mt-[3px]" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-[13px]">{nameOf(item)}</span>
            <span className="shrink-0 text-muted-foreground text-xs">{item.agentType || 'agent'}</span>
          </span>
          {under && (
            <span className="truncate text-muted-foreground text-xs">
              {isLive(item) ? <Shimmer as="span">{under}</Shimmer> : under}
            </span>
          )}
        </div>
        <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-muted-foreground/75">
          <AgentActions item={item} onStop={agent.stopAgent} onBackground={agent.backgroundAgent} />
        </span>
      </div>

      <Conversation className="min-h-0 flex-1">
        <ConversationContent className="gap-3 p-3">
          <SubagentStream item={item} agent={agent} Items={Items} />
        </ConversationContent>
        <ConversationScrollButton streaming={isLive(item)} />
      </Conversation>
    </div>
  );
}

// A shell's output file, read now and every second while it runs and shows.
function useShellOutput(item, showing) {
  const file = shellOutputFile(item);
  const live = isLive(item);
  const [out, setOut] = useState({ text: '', cut: false, missing: false, error: '' });
  useEffect(() => {
    if (!file || !showing) return undefined;
    let gone = false;
    const read = () => window.conn?.agent?.taskOutput?.(file)
      .then((r) => { if (!gone && r) setOut({ text: r.text || '', cut: !!r.cut, missing: !!r.missing, error: r.error || '' }); })
      .catch(() => {});
    read();
    const t = live ? setInterval(read, 1000) : null;
    return () => { gone = true; clearInterval(t); };
  }, [file, live, showing]);
  return { file, ...out };
}

function ShellDetail({ item, agent, showing }) {
  const read = useShellOutput(item, showing);
  // Claude writes a shell's output to a file. Codex sends it, as it comes and
  // then whole with the command's end.
  const own = read.file || !item.input?.command ? null : item.live ?? toolText(item.output);
  const { file, text, cut, missing, error } = own === null ? read : { file: true, text: own };
  const box = useRef(null);
  const pinned = useRef(true);
  // Follows the end while the person has not scrolled up to read.
  useEffect(() => {
    const el = box.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [text]);
  const command = item.input?.command || '';
  const said = !file ? 'This shell did not say where its output goes.'
    : error ? 'Its output cannot be read here.'
      : missing ? 'Its output file is gone (Claude Code clears them once the session ends).'
        : !text ? (isLive(item) ? 'No output yet.' : 'It printed nothing.') : '';
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-slot="background-shell">
      <div className="flex shrink-0 items-start gap-2 border-b px-3 py-2">
        <SubagentGlyph item={item} className="mt-[3px]" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13px]">{nameOf(item)}</span>
          {command && command !== nameOf(item) && <span className="truncate font-mono text-muted-foreground text-xs" title={command}>{command}</span>}
        </div>
        {isLive(item) && item.taskId && (
          <Button variant="ghost" size="icon-xs" title="Stop this shell" aria-label="Stop this shell" onClick={() => agent.stopAgent(item)}>
            <SquareIcon className="size-3" />
          </Button>
        )}
      </div>
      <div
        ref={box}
        onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
        className="min-h-0 flex-1 overflow-auto p-3">
        {cut && <div className="mb-2 text-muted-foreground text-xs">Showing the last 64 KB.</div>}
        {text
          ? <pre data-slot="background-output" className="whitespace-pre-wrap break-words font-mono text-[12px] leading-normal">{text}</pre>
          : <div className="text-muted-foreground text-[13px]">{said}</div>}
        {!isLive(item) && item.summary && <div className="mt-3 text-muted-foreground text-xs">{item.summary}</div>}
      </div>
    </div>
  );
}

export default function AgentsView() {
  useSyncExternalStore(subscribeAgents, getAgentsVersion, getAgentsVersion);
  const { rightOpen } = useLayout();
  const top = useSyncExternalStore(subscribeTop, onTop, onTop);
  const showing = rightOpen && top;

  const { agent, agents: jobs, selected } = agentsState();
  const current = jobs.find((a) => a.id === selected) || jobs[0] || null;
  useSubagentTranscript(agent, current && !isShell(current) ? current : null, showing);

  return (
    <div id="agents-view" data-slot="background-view" className="flex h-full min-h-0 flex-col" hidden={!showing || undefined}>
      {current ? (
        <>
          <Head jobs={jobs} agent={agent} />
          <JobList jobs={jobs} current={current} />
          {/* Keyed, so switching starts the next one scrolled to its end
              rather than wherever the last one was left. */}
          {isShell(current)
            ? <ShellDetail key={current.id} item={current} agent={agent} showing={showing} />
            : <AgentDetail key={current.id} item={current} agent={agent} />}
        </>
      ) : (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon"><LayersIcon /></EmptyMedia>
            <EmptyTitle>Nothing in the background</EmptyTitle>
            <EmptyDescription>Subagents and shells this chat runs in the background show up here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}
