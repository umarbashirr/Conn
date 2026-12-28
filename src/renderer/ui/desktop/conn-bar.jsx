/* The Conn bar (docs/plans/desktop/plan.md D2): a tab hanging from the top
   centre of the screen that shows what the team is doing without Conn's
   window. A working chat's step stays up with Stop while its turn runs; a reply peeks with Reply and
   Open; a need peeks until it is answered and opens into the same amber
   card the chat draws, answered in place. What it shows and when is
   bar-state.js; what it does goes through main's action table. */
import { useEffect, useReducer, useRef, useState } from 'react';
import { ChevronUpIcon, CornerDownLeftIcon, XIcon } from 'lucide-react';

import { initials } from '../../../shared/teammate.js';
import { ConnMark } from '@/components/conn-mark';
import { TeammateBot } from '@/components/teammate-bot';
import { ActionCard } from '@/components/action-card';
import { AskExplain } from '@/components/ask-explain';
import { Button } from '@/components/ui/button';
import { DECISION_CARD, KeyHint, PermPreview, chipClass } from '@/components/perm-preview';
import { cn } from '@/lib/utils';
import { asksEachTime } from '@/lib/tools';
import { initial, shown, step } from './bar-state.js';
import { act, useDesktop } from './use-desktop.js';

// A black notch hanging from the top of the screen.
const TAB = 'relative w-[440px] rounded-b-[14px] bg-black text-fg shadow-[inset_0_-1px_0_rgb(255_255_255/.04)]';

/* The concave shoulders where the notch meets the screen top, one each side.
   Inside the data-shape box, so main's cut keeps them. */
const SHOULDER = 8;
function Shoulder({ side }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute top-0"
      style={{
        width: SHOULDER,
        height: SHOULDER,
        [side]: 0,
        background: `radial-gradient(circle at ${side === 'left' ? '0' : '100%'} 100%, transparent ${SHOULDER - 0.5}px, #000 ${SHOULDER}px)`,
      }} />
  );
}

function Face({ mate, size = 22, state }) {
  if (!mate) {
    return (
      <span className="grid shrink-0 place-items-center rounded-[30%] border border-line bg-raised text-fg" style={{ width: size, height: size }}>
        <ConnMark className="size-[62%]" />
      </span>
    );
  }
  if (mate.mark === 'initials') {
    return (
      <span className="grid shrink-0 place-items-center rounded-[30%] font-semibold text-white" style={{ width: size, height: size, background: mate.color, fontSize: Math.round(size * 0.4) }}>
        {initials(mate.name)}
      </span>
    );
  }
  return <TeammateBot mark={mate.mark} hex={mate.color} props={mate.props} size={size} state={state} still />;
}

const base = (p) => (typeof p === 'string' ? p.split(/[\\/]/).filter(Boolean).pop() || '' : '');

const clock = (from, now) => {
  if (!from) return '';
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// One action, with what went wrong said under the card.
function useAct() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (name, args) => {
    setBusy(true);
    setError('');
    const res = await act(name, args);
    setBusy(false);
    if (res?.error && !res.already) setError(res.error);
    return res;
  };
  return { run, error, busy };
}

function Oops({ error }) {
  return error ? <div data-bar-error className="mt-2 text-[12px] text-failed">{error}</div> : null;
}

/* The head of an open card: whose it is, how many wait, close. */
function Head({ mate, name, more, onNext, onClose }) {
  return (
    <div className="flex items-center gap-2 text-[12px] text-needs">
      <Face mate={mate} size={18} state="waiting" />
      <span className="min-w-0 truncate">{name} needs you</span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {more > 0 && (
          <button type="button" data-bar-action="next" onClick={onNext} className="h-[18px] cursor-pointer rounded-full bg-needs/16 px-2 text-[11px] text-needs hover:bg-needs/25">
            +{more} more
          </button>
        )}
        <button type="button" aria-label="Close" data-bar-action="collapse" onClick={onClose} className="grid size-6 cursor-pointer place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-fg-2">
          <ChevronUpIcon className="size-4" />
        </button>
      </span>
    </div>
  );
}

function PermissionCard({ need, name }) {
  const { run, error, busy } = useAct();
  const decide = (decision) => run('decide', { ...need.decide, decision });
  const open = () => act('open', need.chat ? { chat: need.chat } : {});
  // A login is typed into the card in Conn, never here.
  const typed = need.tool === 'vault_request';
  return (
    <div data-bar-card="permission" className={DECISION_CARD}>
      <div className="text-[14px]">{need.title}</div>
      {!need.explain && need.text && <div className="mt-0.5 line-clamp-3 text-[13px] text-fg-2">{need.text}</div>}
      <AskExplain explain={need.explain} name={name} />
      {need.command && <PermPreview preview={{ kind: 'command', command: need.command }} />}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {typed ? (
          <>
            <Button size="sm" className={chipClass(true)} data-bar-action="open" onClick={open}>Open in Conn</Button>
            <Button size="sm" disabled={busy} variant="outline" className={chipClass(false)} data-bar-action="deny" onClick={() => decide('deny')}>Not now</Button>
          </>
        ) : (
          <>
            <Button size="sm" disabled={busy} className={chipClass(true)} data-bar-action="allow" onClick={() => decide('allow')}>Allow</Button>
            {!asksEachTime(need.tool) && <Button size="sm" disabled={busy} variant="outline" className={chipClass(false)} data-bar-action="always" onClick={() => decide('always')}>Always</Button>}
            <Button size="sm" disabled={busy} variant="outline" className={chipClass(false)} data-bar-action="deny" onClick={() => decide('deny')}>Deny</Button>
            <Button size="sm" variant="ghost" className="ml-auto h-7 text-fg-3" data-bar-action="open" onClick={open}>Open</Button>
          </>
        )}
      </div>
      <Oops error={error} />
    </div>
  );
}

/* A question: an ask_person card answers with `answer`, an AskUserQuestion
   with `decide` carrying the answers, the way the chat's own card does. One
   with several questions is answered in Conn. */
function QuestionCard({ need }) {
  const { run, error } = useAct();
  const several = Array.isArray(need.questions) && need.questions.length > 1;
  const onAnswer = ({ labels, other }) => {
    if (need.answer) return run('answer', { id: need.answer.id, labels, other });
    const q = need.questions?.[0];
    if (!need.decide || !q) return undefined;
    const said = [...labels, other].filter(Boolean).join(', ');
    return run('decide', { ...need.decide, decision: 'allow', input: { questions: need.questions, answers: { [q.question]: said } } });
  };
  const open = () => act('open', need.chat ? { chat: need.chat } : {});
  return (
    <div data-bar-card="question">
      <ActionCard
        id={need.id}
        heading={several ? `${need.questions.length} questions` : need.questions?.[0]?.header || 'Question'}
        title={need.title}
        text={need.text}
        kind={several ? 'confirm' : need.multi ? 'multi' : 'choice'}
        options={several ? [] : need.options}
        other={!several && need.other}
        onAnswer={onAnswer}
        onDismiss={need.answer ? () => run('answer', { id: need.answer.id, dismissed: true }) : undefined}
        compact
        className="max-h-[300px] overflow-y-auto">
        {several ? (
          <Button size="sm" className={chipClass(true)} data-bar-action="open" onClick={open}>Answer in Conn</Button>
        ) : null}
      </ActionCard>
      <Oops error={error} />
    </div>
  );
}

function RoutineCard({ need }) {
  const { run, error } = useAct();
  const failed = need.state === 'failed';
  return (
    <div data-bar-card="routine" className={DECISION_CARD}>
      <div className="text-[14px]">{need.title}</div>
      {need.text && <div className="mt-0.5 line-clamp-3 text-[13px] text-fg-2">{need.text}</div>}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {failed ? (
          <>
            <Button size="sm" className={chipClass(true)} data-bar-action="run" onClick={() => run('run', { routine: need.routine })}>Run again</Button>
            <Button size="sm" variant="outline" className={chipClass(false)} data-bar-action="dismiss" onClick={() => run('dismiss', { id: need.id })}>Dismiss</Button>
          </>
        ) : (
          <Button size="sm" className={chipClass(true)} data-bar-action="open" onClick={() => act('open', need.chat ? { chat: need.chat } : {})}>Open</Button>
        )}
      </div>
      <Oops error={error} />
    </div>
  );
}

function ReplyBox({ reply, mate, name, send }) {
  const { run, error, busy } = useAct();
  const [text, setText] = useState('');
  const box = useRef(null);
  useEffect(() => { box.current?.focus(); }, []);
  const go = async () => {
    const said = text.trim();
    if (!said || busy) return;
    const res = await run('send', {
      chat: reply.chat,
      text: said,
      ...(reply.teammate && { teammate: reply.teammate }),
      ...(reply.session && reply.session !== reply.chat && { session: reply.session }),
      ...(reply.project && { project: reply.project }),
    });
    if (!res?.error) send({ type: 'collapse' });
  };
  return (
    <div data-bar-card="reply" className="px-1 pt-1">
      <div className="flex items-center gap-2 text-[12px] text-fg-2">
        <Face mate={mate} size={18} />
        <span className="min-w-0 truncate">{name}</span>
        <button type="button" aria-label="Close" data-bar-action="collapse" onClick={() => send({ type: 'collapse' })} className="ml-auto grid size-6 cursor-pointer place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-fg-2">
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="mt-1 line-clamp-3 text-[13px] text-fg-2">{reply.line}</div>
      <div className="mt-2 flex items-end gap-1.5 rounded-[12px] border border-line bg-raised p-1.5 focus-within:border-primary/60">
        <textarea
          ref={box}
          data-bar-reply
          rows={2}
          value={text}
          placeholder={`Reply to ${name}…`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); }
            else if (e.key === 'Escape') send({ type: 'collapse' });
          }}
          className="max-h-28 min-h-9 flex-1 resize-none bg-transparent px-1.5 py-1 text-[13px] outline-none placeholder:text-fg-3" />
        <Button size="sm" disabled={!text.trim() || busy} className={chipClass(true)} data-bar-action="send" onClick={go}>
          Send<KeyHint><CornerDownLeftIcon className="inline size-2.5" /></KeyHint>
        </Button>
      </div>
      <Oops error={error} />
    </div>
  );
}

export function ConnBar() {
  const s = useDesktop();
  const idle = !!s?.prefs?.idleVisible;
  const [bar, dispatch] = useReducer((st, e) => step(st, e, { idle: e.idle }), initial);
  const send = (e) => dispatch({ ...e, idle });
  const [now, setNow] = useState(() => Date.now());

  const team = s?.team;
  useEffect(() => { if (team) dispatch({ type: 'team', team, now: Date.now(), idle }); }, [team]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { dispatch({ type: 'idle', idle }); }, [idle]);
  const up = bar.mode === 'peek' || bar.mode === 'open';
  useEffect(() => {
    if (!up) return undefined;
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      dispatch({ type: 'tick', now: at, idle });
    }, 500);
    return () => clearInterval(t);
  }, [up, idle]);

  if (!s || s.hidden || !team) return null;
  const view = shown(bar, team);
  if (view.mode === 'hidden') return null;

  const mateOf = (id) => team.teammates?.find((t) => t.id === id) || null;
  const frame = (children, extra) => (
    <div className="flex w-screen justify-center">
      <div data-shape className="relative" style={{ paddingInline: SHOULDER }}>
        <Shoulder side="left" />
        <Shoulder side="right" />
        <div
          data-slot="conn-bar"
          data-mode={view.mode}
          data-kind={view.kind || 'idle'}
          onPointerEnter={() => send({ type: 'hold' })}
          onPointerLeave={() => send({ type: 'release', now: Date.now() })}
          className={cn(TAB, 'animate-in fade-in-0 duration-150 motion-reduce:animate-none', extra)}>
          {children}
        </div>
      </div>
    </div>
  );

  if (view.mode === 'idle') {
    return frame(
      <button type="button" aria-label="Open Conn" data-bar-action="open" onClick={() => act('open', {})} className="grid h-5 w-full cursor-pointer place-items-center text-fg-2 hover:text-fg">
        <ConnMark className="size-3.5" />
      </button>,
      '!w-[52px] rounded-b-[10px]',
    );
  }

  const { kind, row, more, others } = view;
  const mate = mateOf(row.teammate);
  // A chat with no teammate goes by its title, else its folder.
  const name = mate?.name || (kind !== 'need' && row.title) || base(row.project) || 'Conn';

  if (kind === 'need' && view.mode === 'open') {
    const Card = row.kind === 'permission' ? PermissionCard : row.kind === 'question' ? QuestionCard : RoutineCard;
    return frame(
      <>
        <div className="mb-2 px-1">
          <Head mate={mate} name={name} more={more} onNext={() => send({ type: 'next' })} onClose={() => send({ type: 'collapse' })} />
        </div>
        <Card key={row.id} need={row} name={mate?.name} />
      </>,
      'rounded-b-[20px] p-2.5',
    );
  }
  if (kind === 'reply' && view.mode === 'open') return frame(<ReplyBox key={row.chat} reply={row} mate={mate} name={name} send={send} />, 'rounded-b-[20px] p-2.5');

  if (kind === 'need') {
    return frame(
      <button type="button" data-bar-action="expand" onClick={() => send({ type: 'expand' })} className="flex h-[38px] w-full cursor-pointer items-center gap-2.5 px-2.5 text-left">
        <Face mate={mate} state="waiting" />
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-needs" />
          <span className="shrink-0 text-needs">{name}</span>
          <span className="min-w-0 truncate text-fg-2">{row.title}</span>
        </span>
        {more > 0 && <span className="h-[18px] shrink-0 rounded-full bg-needs/16 px-2 text-[11px] leading-[18px] text-needs">+{more}</span>}
      </button>,
    );
  }

  if (kind === 'reply') {
    return frame(
      <div className="flex w-full items-center gap-2.5 py-2 pr-2 pl-2.5">
        <Face mate={mate} state={row.failed ? 'failed' : 'idle'} />
        <span className="min-w-0 flex-1 text-[13px]">
          <span className={cn('block font-medium', row.failed && 'text-failed')}>{row.failed ? `${name} hit a problem` : `${name} replied`}</span>
          <span className="line-clamp-2 text-fg-2">{row.line}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="outline" className={chipClass(false)} data-bar-action="reply" onClick={() => send({ type: 'expand' })}>Reply</Button>
          <Button size="sm" variant="ghost" className="h-7 text-fg-3" data-bar-action="open" onClick={() => { act('open', { chat: row.chat }); send({ type: 'dismiss' }); }}>Open</Button>
        </span>
      </div>,
    );
  }

  // A teammate working: its face, the step it is on, how long, and Stop.
  return frame(
    <div className="flex h-[38px] w-full items-center gap-2.5 pr-2 pl-2.5">
      <Face mate={mate} state="working" />
      <span className="min-w-0 flex-1 truncate text-[13px]">
        <span className="font-medium">{name}</span> <span className="text-fg-3">·</span> <span className="text-fg-2">{row.step}</span>
      </span>
      {others > 0 && <span data-bar-others className="h-[18px] shrink-0 rounded-full bg-hover px-2 text-[11px] leading-[18px] text-fg-2">+{others} working</span>}
      <span className="shrink-0 text-[12px] text-fg-3 tabular-nums">{clock(row.at, now)}</span>
      <Button size="sm" variant="outline" className={chipClass(false)} data-bar-action="stop" onClick={() => act('stop', { chat: row.chat })}>Stop</Button>
    </div>,
  );
}
