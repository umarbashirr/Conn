/* First-run setup: two screens over the whole window. Which agent, and what
   Conn is for. Everything else has a default and a place in Settings. It shows
   on a new install (settings.onboarding.done is false; main marks a settings
   file from before setup existed as done), and again on demand from Settings
   and the palette.

   Each screen writes what it sets when you continue, and the one on screen is
   kept in settings, so quitting half way resumes there. Enter continues; Esc
   does nothing, so setup is never dropped by a stray key. The top strip is left
   empty: the window's buttons are there, and the editor's switch beside them. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CheckIcon, CodeXmlIcon, CoffeeIcon, ExternalLinkIcon, FolderIcon, FolderPlusIcon, LogInIcon, PlusIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { ProviderLogo } from '@/components/provider-logo';
import { TeammateBot } from '@/components/teammate-bot';
import { startIn } from '@/lib/use-for';
import { cn } from '@/lib/utils';
import { useSettings } from '../../useSettings.js';
import { AGENT_SETUP, loginLine, setupOf } from '../../../../shared/agent-setup.js';
import { onProject, openFolder, project, shortPath } from '../../../project.js';
import { LoginTerminal } from './login-terminal';

const LAST = 1;

export default function Onboarding() {
  const { settings, set } = useSettings();
  const [again, setAgain] = useState(false);
  const [at, setAt] = useState(null);
  const next = useRef(null);
  const root = useRef(null);

  const ob = settings?.onboarding;
  const showing = !!ob && (again || !ob.done);
  const step = Math.min(at ?? (again ? 0 : ob?.step || 0), LAST);

  useEffect(() => {
    window.connOnboarding = { open: () => { setAt(0); setAgain(true); } };
    return () => { delete window.connOnboarding; };
  }, []);

  const go = useCallback((n) => {
    setAt(n);
    if (!ob?.done) set({ onboarding: { step: n } });
  }, [ob?.done, set]);

  const finish = useCallback(async (use) => {
    await set({ onboarding: { done: true, step: 0 }, startup: { use } });
    setAgain(false);
    setAt(null);
    startIn(use);
  }, [set]);

  // The keyboard comes along, or Enter would press what is behind.
  useEffect(() => { if (showing) root.current?.focus(); }, [showing, step]);

  useEffect(() => {
    if (!showing) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      // The sign-in terminal keeps its own keys, and a button its own Enter.
      if (document.querySelector('[role="dialog"]:not([data-slot="onboarding"])') || e.target?.closest?.('button, a')) return;
      e.preventDefault();
      next.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showing]);

  if (!showing) return null;
  const Step = step === 0 ? AgentStep : UseStep;
  return (
    <div
      ref={root}
      tabIndex={-1}
      data-slot="onboarding"
      data-step={step === 0 ? 'agent' : 'use'}
      role="dialog"
      aria-modal="true"
      aria-label="Set up Conn"
      className="fixed inset-0 z-[19] flex flex-col bg-background text-foreground outline-none">
      <div className="h-[47px] flex-none" style={{ WebkitAppRegion: 'drag' }} />
      <div className="flex min-h-0 flex-1 overflow-y-auto px-6 pb-12">
        <div key={step} className="onb-step m-auto w-full max-w-[520px]">
          <div className="mb-7 flex flex-col items-center gap-2 text-center">
            <TeammateBot mark="guide" hex="hsl(var(--brand))" size={64} />
            <span className="mt-2 text-[13px] text-fg-3">Step {step + 1} of {LAST + 1}</span>
          </div>
          <Step settings={settings} set={set} go={go} finish={finish} next={next} />
        </div>
      </div>
    </div>
  );
}

function Head({ title, children }) {
  return (
    <div className="mb-6 flex flex-col items-center gap-2 text-center">
      <h1 data-slot="onboarding-title" className="font-semibold text-[28px] leading-tight tracking-tight">{title}</h1>
      <p className="text-[15px] leading-prose text-fg-2">{children}</p>
    </div>
  );
}

// `next` is what the button does, and Enter.
function Foot({ children, label, disabled, onNext, next }) {
  next.current = disabled ? null : onNext;
  return (
    <div className="mt-8 flex items-center gap-2">
      {children}
      <span className="flex-1" />
      <Button data-slot="onboarding-continue" disabled={disabled} onClick={onNext}>{label}</Button>
    </div>
  );
}

const ROW = 'flex items-center gap-3 px-4 py-3';
const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60';

/* ----------------------------------------------------------------- Agent */

const signedIn = (p) => !!p.account;

/* The agents Conn found, with the signed-in one picked. The rest are a click
   away, or all there is when it found none. It looks again whenever the window
   is come back to, as after installing one. */
function AgentStep({ settings, set, go, finish, next }) {
  const [found, setFound] = useState(null);
  const [picked, setPicked] = useState(null);
  const [more, setMore] = useState(false);
  const [signing, setSigning] = useState(null);

  const look = useCallback(async (again) => {
    const here = await window.conn.agent.found(again).catch(() => []);
    setFound(here);
    setPicked((was) => (here.some((p) => p.id === was) ? was
      : (here.find((p) => p.id === settings.agent.provider && signedIn(p)) || here.find(signedIn) || here[0])?.id || null));
  }, [settings.agent.provider]);
  useEffect(() => {
    look(false);
    const onFocus = () => look(true);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [look]);

  const byId = new Map((found || []).map((p) => [p.id, p]));
  const here = AGENT_SETUP.filter((a) => byId.has(a.id));
  const others = AGENT_SETUP.filter((a) => !byId.has(a.id));
  const signer = signing && byId.get(signing);

  return (
    <>
      <Head title="Choose your agent">
        {found && !here.length ? 'Conn works with the plan you already have. Install one of these and it shows up here.' : 'Conn uses the plan you already have. You can switch any time.'}
      </Head>
      <div data-slot="onboarding-agents" className="flex flex-col divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-sheet">
        {!found && <div className={cn(ROW, 'justify-center py-6 text-[14px] text-fg-3')}><Spinner />Looking for agents on this computer</div>}
        {here.map((a) => {
          const p = byId.get(a.id);
          const on = picked === a.id;
          return (
            <div key={a.id} data-agent={a.id} data-agent-state={p.account ? 'ready' : 'signin'} className={cn('flex items-center transition-colors', on ? 'bg-brand/8' : 'hover:bg-hover/50')}>
              <button type="button" aria-pressed={on} onClick={() => setPicked(a.id)} className={cn(ROW, RING, 'min-w-0 flex-1 text-left')}>
                <ProviderLogo id={a.id} className="size-5 shrink-0" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium text-[15px]">{a.name}</span>
                  <span className="truncate text-[13px] text-fg-3">{p.account || 'Not signed in'}</span>
                </span>
                {on && <CheckIcon aria-hidden className="size-4 shrink-0 text-brand" strokeWidth={3} />}
              </button>
              {!p.account && <Button size="sm" variant="outline" data-slot="agent-sign-in" className="mr-4" onClick={() => setSigning(a.id)}><LogInIcon />Sign in</Button>}
            </div>
          );
        })}
        {found && (more || !here.length) && others.map((a) => (
          <div key={a.id} data-agent={a.id} data-agent-state="missing" className={ROW}>
            <ProviderLogo id={a.id} className="size-5 shrink-0 opacity-60" />
            <span className="flex-1 text-[15px] text-fg-2">{a.name}</span>
            <Button size="sm" variant="ghost" data-slot="agent-install-page" className="text-fg-2" onClick={() => window.conn.links.openExternal(a.page)}>Install<ExternalLinkIcon /></Button>
          </div>
        ))}
        {here.length > 0 && !more && others.length > 0 && (
          <button type="button" data-slot="onboarding-more" onClick={() => setMore(true)} className={cn(ROW, RING, 'text-[13px] text-fg-3 hover:bg-hover/50 hover:text-fg')}>
            Other agents
          </button>
        )}
      </div>
      <Foot
        next={next}
        label="Continue"
        disabled={!found}
        onNext={async () => {
          if (picked && picked !== settings.agent.provider) await set({ agent: { provider: picked } });
          go(1);
        }}>
        <Button variant="ghost" data-slot="onboarding-skip" className="text-fg-3" onClick={() => finish(settings.startup.use || 'code')}>Skip setup</Button>
      </Foot>
      <LoginTerminal
        open={!!signer}
        name={signer ? setupOf(signer.id).name : ''}
        line={signer ? loginLine(signer.id, signer.path) : ''}
        onClose={() => { setSigning(null); look(true); }} />
    </>
  );
}

/* ------------------------------------------------------------------- Use */

const USES = [
  { id: 'code', Icon: CodeXmlIcon, title: 'Coding', line: 'Opens on your projects.' },
  { id: 'everyday', Icon: CoffeeIcon, title: 'Everyday work', line: 'Opens on Home, for research and writing.' },
];

// Teammates' own folders are left out where it is read: filtering here would
// hand the store a new array on every read.
const getProjects = () => project.projects;

/* What comes first, not what is there: lib/use-for.js says what it moves. For
   coding, a folder to start in too. */
function UseStep({ settings, go, finish, next }) {
  const [use, setUse] = useState(settings.startup.use || 'code');
  const open = (useSyncExternalStore(onProject, getProjects, getProjects) || []).filter((p) => !p.own);
  const [recent, setRecent] = useState([]);
  useEffect(() => {
    let live = true;
    window.conn.onboarding.recentRepos().then((r) => { if (live) setRecent(r || []); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const offers = recent.filter((r) => !open.some((p) => p.dir === r.dir)).slice(0, 4);

  return (
    <>
      <Head title="What will you use Conn for?">This only sets what you see first. Everything is there either way.</Head>
      <div role="radiogroup" aria-label="What will you use Conn for?" className="grid grid-cols-2 gap-3">
        {USES.map((u) => (
          <button
            key={u.id}
            type="button"
            role="radio"
            aria-checked={use === u.id}
            data-use-choice={u.id}
            onClick={() => setUse(u.id)}
            className={cn('flex flex-col gap-1 rounded-[12px] border bg-sheet p-4 text-left transition-colors hover:bg-hover/50', RING, use === u.id ? 'border-brand ring-2 ring-brand/30' : 'border-line')}>
            <u.Icon className="mb-2 size-5 text-brand" />
            <span className="font-medium text-[15px]">{u.title}</span>
            <span className="text-[13px] leading-prose text-fg-3">{u.line}</span>
          </button>
        ))}
      </div>
      {use === 'code' && (
        <>
          <div data-slot="onboarding-folders" className="mt-5 flex flex-col divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-sheet">
            {open.map((p) => (
              <div key={p.dir} data-folder={p.dir} className={cn(ROW, 'py-2.5 text-[14px]')}>
                <FolderIcon className="size-4 shrink-0 text-fg-3" />
                <span className="truncate">{p.name}</span>
                <span className="min-w-0 flex-1 truncate text-right text-[12px] text-fg-3">{shortPath(p.dir)}</span>
              </div>
            ))}
            <button type="button" data-slot="onboarding-add-folder" onClick={() => openFolder()} className={cn(ROW, RING, 'text-left text-[14px] text-fg-2 transition-colors hover:bg-hover/50 hover:text-fg')}>
              <FolderPlusIcon className="size-4 shrink-0" />{open.length ? 'Open another folder' : 'Open a folder'}
            </button>
          </div>
          {offers.length > 0 && (
            <div data-slot="onboarding-suggested" className="mt-3 flex flex-wrap gap-2">
              {offers.map((r) => (
                <Button key={r.dir} size="sm" variant="outline" title={r.dir} data-suggested-folder={r.dir} className="rounded-full text-fg-2" onClick={() => openFolder({ dir: r.dir })}>
                  <PlusIcon />{r.name}
                </Button>
              ))}
            </div>
          )}
        </>
      )}
      <Foot next={next} label="Start using Conn" onNext={() => finish(use)}>
        <Button variant="ghost" data-slot="onboarding-back" className="text-fg-2" onClick={() => go(0)}>Back</Button>
      </Foot>
    </>
  );
}
