/* Home: the whole team at a glance (UI pass, audit items 11 and 12).

   Teammates are bots that work on their own, so the first thing to see is
   the team, not a chat: a box to give any of them something to do; what waits
   on you, from every teammate, answerable here where the card allows it, and
   routines that failed or were missed; one card per teammate saying what it
   is doing; what the team finished, day by day; and beside that the week
   ahead and what each one used.

   It takes the chat's place with the list left up,
   and Escape goes back to the chats. Every number on it comes from the
   stores that already follow it (teammate-status.js reads them), so Home,
   the list and the Schedule page never disagree. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  CheckIcon, CircleAlertIcon, CircleHelpIcon, CirclePauseIcon, CircleXIcon, ClockAlertIcon, MessageSquareIcon, PlayIcon, RepeatIcon,
  UserRoundPlusIcon, UsersRoundIcon, XIcon, ZapIcon,
} from 'lucide-react';

import { AskExplain } from '@/components/ask-explain';
import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { HomeActivity } from '@/components/home-activity';
import { HomeAsk } from '@/components/home-ask';
import { HomeSchedule } from '@/components/home-schedule';
import { HomeUsage } from '@/components/home-usage';
import { PAGE_COLUMN, PageHead, PageTop } from '@/components/page';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { TeammateCard } from '@/components/teammate-card';
import { daysAhead, greeting, troubles } from '@/lib/home';
import { cn } from '@/lib/utils';
import { setPage } from '../shell/page-store';
import { getRailVersion, relative, subscribeRail } from '../shell/rail-store';
import { getRecallVersion, loadToday, loadUsage, startRecall, subscribeRecall } from '../shell/recall-store.js';
import {
  getRoutinesVersion, loadHomeRuns, loadRoutines, openRoutineDialog, routinesState, runNow, startRoutines, subscribeRoutines,
} from '../shell/routines-store.js';
import { decide as decideSkill, getSkillsVersion, openSkills, subscribeSkills } from '../shell/skills-store.js';
import { getTeamVersion, loadTeam, subscribeTeam } from '../shell/team-store.js';
import { openCard, openRun } from '../shell/team-jump';
import { answerCard, getActionsVersion, loadActions, subscribeActions } from '../shell/actions-store.js';
import { getWorkVersion, loadWork, subscribeWork } from '../shell/work-store.js';
import { needsNow, teammateStatus } from '../shell/teammate-status.js';
import { getTeammatesVersion, openEditor, subscribeTeammates, teammateById, teammatesState } from '../shell/teammates-store.js';
import { usePageEscape } from './page';

// How often today's spend and the days ahead are asked for again while Home
// is up.
const EVERY = 60 * 1000;

function useStores() {
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useSyncExternalStore(subscribeTeam, getTeamVersion, getTeamVersion);
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  useSyncExternalStore(subscribeActions, getActionsVersion, getActionsVersion);
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
}

// A section's heading with its count, the page's one size of label.
function Label({ children, count }) {
  return (
    <>
      {children}
      {count > 0 && <span className="ml-1.5 font-normal text-fg-3/80 tabular-nums">{count}</span>}
    </>
  );
}

// A section whose body is a grid of cards rather than a card of rows: the
// same label line as Group, then the cards.
function Section({ label, action, slot, className, children }) {
  return (
    <section className={cn('mb-8', className)}>
      <div className="mb-2 flex items-center gap-2 px-0.5">
        <h3 className="min-w-0 flex-1 truncate font-medium text-[12px] text-fg-3">{label}</h3>
        {action}
      </div>
      <div data-slot={slot} className="grid gap-3">{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------- needs you

const NEED_ICON = { permission: CircleAlertIcon, question: CircleHelpIcon, pause: CirclePauseIcon, skill: ZapIcon, routine: RepeatIcon, action: MessageSquareIcon };

// What one card asks, in the words the chat's own card would open with.
function needLine(n) {
  if (n.kind === 'skill') {
    const p = n.proposal;
    return p.kind === 'change' && p.current ? `Suggests a change to ${p.title || p.name}` : `Wants to save a skill: /${p.name}`;
  }
  if (n.kind === 'routine') return `${n.run.name || 'A routine'} is waiting for you`;
  if (n.kind === 'action') return n.card.title;
  // A project session the teammate started asks: said under the teammate.
  if (n.kind === 'workask') return `${n.chat.title || 'Project work'}: ${n.ask.line}`;
  return n.ask.line;
}

function openNeed(n) {
  if (n.kind === 'skill') return openSkills({ proposal: n.proposal.id });
  if (n.kind === 'routine') return openRun(n.run);
  if (n.kind === 'action') return openCard(n.card);
  return window.connChat?.open(n.chat);
}

/* One thing waiting on you. A permission is answered here: Allow or Deny,
   the chat's own card settles with it. A skill suggestion is saved here, or
   reviewed in the editor. Anything with more to read (a question, a pause,
   a routine run in a chat this window has not got) opens where it is. */
function NeedCard({ need: n }) {
  const [busy, setBusy] = useState(false);
  const Icon = NEED_ICON[n.kind] || CircleAlertIcon;
  const t = n.teammate;
  const answer = (decision) => {
    if (busy) return;
    setBusy(true);
    window.connChat?.decide?.(n.chat.key, n.ask.id, decision);
  };
  // An ask_person card with at most three single answers is answered here;
  // a multi, or one that wants words, opens in the chat.
  const card = n.kind === 'action' ? n.card : null;
  const inPlace = card && card.kind !== 'multi' && card.options.length <= 3;
  const pick = async (label) => {
    if (busy) return;
    setBusy(true);
    const res = await answerCard(card.id, { labels: [label] }, 'home');
    if (res?.error) setBusy(false);
  };
  // A card whose question was settled in words, or sits too far back in the
  // chat to find, is cleared from here.
  const dismiss = async () => {
    if (busy) return;
    setBusy(true);
    const res = await answerCard(card.id, { dismissed: true }, 'home');
    if (res?.error) setBusy(false);
  };
  const save = async () => {
    if (busy) return;
    setBusy(true);
    await decideSkill(n.proposal.id, 'save');
    setBusy(false);
  };
  return (
    <div
      data-slot="home-need"
      data-need-kind={n.kind}
      data-need={n.id}
      style={tintStyle(t)}
      className="flex min-w-0 flex-col gap-2 rounded-[10px] border border-needs/35 bg-sheet px-3.5 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <TeammateAvatar teammate={t} size={22} />
        <span className="min-w-0 truncate font-medium text-[13px]">{t.name}</span>
        <Icon className="size-3.5 shrink-0 text-needs" aria-hidden />
        {n.at > 0 && <span className="ml-auto shrink-0 text-[12px] text-fg-3 tabular-nums">{relative(n.at)}</span>}
      </div>
      <p className="line-clamp-2 min-h-[2lh] text-[13px] text-fg leading-snug" title={needLine(n)}>{needLine(n)}</p>
      {/* Allow is here, so what it allows is too. */}
      {(n.kind === 'permission' || n.kind === 'workask') && <AskExplain explain={n.ask.explain} name={n.kind === 'permission' ? t.name : ''} className="mt-0 mb-0.5" />}
      <div className="flex flex-wrap items-center gap-1.5">
        {inPlace && card.options.map((o, i) => (
          <Button
            key={o.label}
            size="xs"
            variant={i ? 'outline' : 'default'}
            className={cn('rounded-full px-3', !i && 'bg-tm text-on-tm hover:bg-tm/90')}
            disabled={busy}
            data-home-option={o.label}
            onClick={() => pick(o.label)}>
            {o.label}
          </Button>
        ))}
        {(n.kind === 'permission' || (n.kind === 'workask' && n.ask.kind === 'permission')) && (
          <>
            <Button size="xs" className="rounded-full px-3" disabled={busy} data-home-allow={n.id} onClick={() => answer('allow')}>
              <CheckIcon />
              Allow
            </Button>
            <Button size="xs" variant="outline" className="rounded-full px-3" disabled={busy} data-home-deny={n.id} onClick={() => answer('deny')}>
              <XIcon />
              Deny
            </Button>
          </>
        )}
        {n.kind === 'skill' && (
          <Button size="xs" className="rounded-full px-3" disabled={busy} onClick={save}>
            Save
          </Button>
        )}
        <Button
          size="xs"
          variant={n.kind === 'permission' || n.kind === 'skill' || inPlace || (n.kind === 'workask' && n.ask.kind === 'permission') ? 'ghost' : 'outline'}
          className="rounded-full px-3 text-fg-2"
          onClick={() => openNeed(n)}>
          {n.kind === 'skill' ? 'Review' : 'Open'}
        </Button>
        {card && (
          <Button size="xs" variant="ghost" className="rounded-full px-3 text-fg-2" disabled={busy} data-home-dismiss={card.id} onClick={dismiss}>
            Dismiss
          </Button>
        )}
      </div>
    </div>
  );
}

// Run ids put away from Home, the newest hundred.
const PUT_AWAY = 'conn.home.dismissed';
function putAway() {
  try {
    const ids = JSON.parse(localStorage.getItem(PUT_AWAY));
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

function troubleLine(x) {
  if (x.off) return `Turned off after failing ${x.count} times in a row`;
  if (x.kind === 'missed') return x.count > 1 ? `Missed its last ${x.count} runs. ${x.why || 'Conn was not running'}.` : `Missed. ${x.why || 'Conn was not running'}.`;
  return `Failed. ${x.why || 'The run ended with an error.'}`;
}

/* A routine whose newest run failed or never happened: run it now, read what
   went wrong, or put it away until it goes wrong again. */
function TroubleCard({ trouble: x, onDismiss }) {
  const [busy, setBusy] = useState(false);
  const t = teammateById(x.teammate);
  if (!t) return null;
  const again = async () => {
    setBusy(true);
    await runNow(x.routine);
    setBusy(false);
  };
  const Icon = x.kind === 'failed' ? CircleXIcon : ClockAlertIcon;
  return (
    <div
      data-slot="home-need"
      data-need-kind={x.kind}
      data-need={x.id}
      style={tintStyle(t)}
      className={cn('flex min-w-0 flex-col gap-2 rounded-[10px] border bg-sheet px-3.5 py-3', x.kind === 'failed' ? 'border-failed/40' : 'border-line')}>
      <div className="flex min-w-0 items-center gap-2">
        <TeammateAvatar teammate={t} size={22} />
        <span className="min-w-0 truncate font-medium text-[13px]" title={x.name}>{x.name}</span>
        <Icon className={cn('size-3.5 shrink-0', x.kind === 'failed' ? 'text-failed' : 'text-fg-3')} aria-hidden />
        <span className="ml-auto shrink-0 text-[12px] text-fg-3 tabular-nums">{relative(x.at)}</span>
      </div>
      <p className="line-clamp-2 min-h-[2lh] text-[13px] text-fg-2 leading-snug" title={troubleLine(x)}>{troubleLine(x)}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant="outline" className="rounded-full px-3" disabled={busy} data-home-again={x.routine} onClick={again}>
          <PlayIcon />
          Run now
        </Button>
        {x.kind === 'failed' && (x.run.chat || x.run.session) && (
          <Button size="xs" variant="ghost" className="rounded-full px-3 text-fg-2" onClick={() => openRun(x.run)}>Open</Button>
        )}
        <Button size="xs" variant="ghost" className="rounded-full px-3 text-fg-2" data-home-dismiss={x.run.id} onClick={() => onDismiss(x.run.id)}>Dismiss</Button>
      </div>
    </div>
  );
}

function NeedsStrip({ needs, wrong, onDismiss }) {
  if (!needs.length && !wrong.length) return null;
  return (
    <Section
      label={<Label count={needs.length + wrong.length}>{needs.length ? 'Needs you' : 'Worth a look'}</Label>}
      slot="home-needs"
      className="[&>[data-slot]]:grid-cols-[repeat(auto-fill,minmax(280px,1fr))]">
      {needs.map((n) => <NeedCard key={n.id} need={n} />)}
      {wrong.map((x) => <TroubleCard key={x.id} trouble={x} onDismiss={onDismiss} />)}
    </Section>
  );
}

// ---------------------------------------------------------------- team

/* Three or more fill the row between them; one or two keep a card's width
   rather than stretch across the page. */
function Team({ team }) {
  return (
    <Section
      label={<Label count={team.length}>Team</Label>}
      slot="home-team"
      className={team.length > 2
        ? '[&>[data-slot]]:grid-cols-[repeat(auto-fit,minmax(270px,1fr))]'
        : '[&>[data-slot]]:grid-cols-[repeat(auto-fill,minmax(320px,1fr))]'}>
      {team.map((t) => <TeammateCard key={t.id} teammate={t} />)}
    </Section>
  );
}

// ---------------------------------------------------------------- empty

function BuildYourTeam() {
  return (
    <Empty data-slot="home-empty" className="flex-1 pb-24">
      <EmptyHeader>
        <EmptyMedia variant="icon"><UsersRoundIcon /></EmptyMedia>
        <EmptyTitle>Build your team</EmptyTitle>
        <EmptyDescription>
          Teammates are bots you talk to by name. They work on their own with routines, and browse in tabs you can watch.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" className="rounded-full" onClick={() => openEditor()}>
          <UserRoundPlusIcon />
          New teammate
        </Button>
      </EmptyContent>
    </Empty>
  );
}

// ---------------------------------------------------------------- page

// "Thursday 24 December · 1 working · 2 need you · 3 runs left today": the
// head's one line, only what there is.
function summary(team, needs, wrong, data) {
  const working = team.filter((t) => teammateStatus(t).state === 'working').length;
  const failed = wrong.filter((x) => x.kind === 'failed').length;
  const left = (daysAhead(data, 1)[0]?.runs || []).filter((r) => !r.run && !r.skipped && r.at >= data.now).length;
  return [
    new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', ''),
    working && `${working} working`,
    needs.length && `${needs.length} ${needs.length === 1 ? 'needs' : 'need'} you`,
    failed && `${failed} ${failed === 1 ? 'routine' : 'routines'} failed`,
    left && `${left} ${left === 1 ? 'run' : 'runs'} left today`,
  ].filter(Boolean).join(' · ');
}

export function HomePage() {
  useStores();
  usePageEscape(() => setPage(null), '120px');
  const [dismissed, setDismissed] = useState(putAway);
  const { list: team, loaded } = teammatesState();
  const { ahead, data: week, recent } = routinesState();
  const data = ahead || week;

  useEffect(() => {
    startRoutines();
    loadRoutines();
    loadHomeRuns();
    loadTeam();
    loadActions();
    loadWork();
    startRecall();
    loadToday();
    loadUsage();
    const every = setInterval(() => { loadToday(); loadHomeRuns(); }, EVERY);
    return () => clearInterval(every);
  }, []);
  const needs = needsNow();
  const wrong = troubles({ runs: recent || [], routines: data?.routines || [], dismissed, now: data?.now || Date.now() })
    .filter((x) => teammateById(x.teammate));
  const dismiss = (id) => {
    const next = [...putAway().filter((x) => x !== id), id].slice(-100);
    localStorage.setItem(PUT_AWAY, JSON.stringify(next));
    setDismissed(next);
  };
  const empty = loaded && !team.length;

  return (
    <div data-slot="home-page" className="flex h-full min-h-0 flex-col bg-sheet text-foreground">
      <div data-drag className="flex-none">
        <PageTop />
        <PageHead
          className={cn(PAGE_COLUMN, 'pt-2')}
          title={empty ? 'Home' : greeting(Date.now())}
          description={loaded && !empty ? summary(team, needs, wrong, data) : 'Your team, at a glance.'}>
          {!empty && (
            <>
              <Button size="sm" variant="outline" className="rounded-full" onClick={() => openRoutineDialog({})}>
                <RepeatIcon />
                New routine
              </Button>
              <Button size="sm" variant="outline" className="rounded-full" onClick={() => openEditor()}>
                <UserRoundPlusIcon />
                New teammate
              </Button>
            </>
          )}
        </PageHead>
      </div>
      {empty ? (
        <BuildYourTeam />
      ) : !loaded ? (
        <div className="flex flex-1 items-center justify-center text-[13px] text-fg-3">Loading…</div>
      ) : (
        <div data-slot="home-body" className="@container/home min-h-0 flex-1 overflow-y-auto">
          <div className={cn(PAGE_COLUMN, 'pb-10')}>
            <HomeAsk team={team} />
            <NeedsStrip needs={needs} wrong={wrong} onDismiss={dismiss} />
            <Team team={team} />
            <div className="grid min-w-0 items-start gap-x-5 @min-[820px]/home:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
              <HomeActivity team={team} />
              <div className="min-w-0">
                <HomeSchedule data={data} />
                <HomeUsage team={team} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
