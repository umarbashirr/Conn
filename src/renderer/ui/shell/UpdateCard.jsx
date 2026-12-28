/* A new Conn, said and installed in one place: the card over the foot of the
   spaces rail, and the rail's button that opens it.

   The card comes up by itself once a version is out, whatever is on screen,
   and takes no focus. Put away, it asks again the next day; the rail's button
   and the header's stay until the update is in. One button carries the whole
   update: download, install, restart. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpIcon, CheckIcon, ExternalLinkIcon, LoaderCircleIcon, RotateCcwIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { ConnMark } from '@/components/conn-mark';
import { cn } from '@/lib/utils';
import { highlights } from '../../../shared/release.js';
import { useSettings, useUpdates } from '../useSettings';
import { modalStore } from './modal-store';
import { liveChats, subscribeRail, getRailVersion } from './rail-store';

export const updateCard = modalStore();

const DAY = 24 * 60 * 60 * 1000;
const mb = (bytes) => `${Math.round(bytes / 1048576)} MB`;

/* What the person sees after Conn has handed the file over, where the last
   step is the system's or theirs. */
const HANDED = {
  nsis: { title: 'The installer is running', text: 'Conn closes and opens again on the new version.' },
  dmg: { title: 'One step left', text: 'Drag Conn into Applications and replace the old one. Then quit Conn and open it again.' },
  appimage: { title: 'One step left', text: 'The new Conn is in your Downloads folder. Quit this one and open that file.' },
  deb: { title: 'One step left', text: 'Finish in your package installer. Then restart Conn.' },
};
const INSTALLING = {
  deb: 'Your computer asks for your password.',
  tree: 'Your computer asks for your password.',
};

// Where the update stands. One answer for the card and the rail's button.
export function updatePhase(u) {
  if (u.restart?.ready || u.installed) return 'ready';
  if (u.installing) return 'installing';
  if (u.progress) return 'downloading';
  if (u.failed) return 'failed';
  if (u.handed) return 'handed';
  if (u.app.behind && u.kind !== 'dev') return 'offer';
  return null;
}

const percentOf = (p) => (p?.total ? Math.max(0, Math.min(100, Math.round((p.received / p.total) * 100))) : 0);

function Card({ updates, phase, onLater }) {
  const { app, kind, progress, restart } = updates;
  useSyncExternalStore(subscribeRail, getRailVersion);
  const busy = liveChats().some((c) => c.busy);
  const next = restart?.ready ? restart.installed : app.latest;
  const news = highlights(app.latest === next ? app.notes : '');
  const percent = percentOf(progress);
  const handed = HANDED[kind] || HANDED.deb;

  const title = {
    offer: `Conn ${next} is out`,
    downloading: `Downloading Conn ${next}`,
    installing: `Installing Conn ${next}`,
    handed: handed.title,
    ready: `Conn ${next} is ready`,
    failed: 'The update did not finish',
  }[phase];

  return (
    <section
      data-slot="update-card"
      data-phase={phase}
      aria-label={title}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onLater(); } }}
      className="fixed bottom-3 left-[62px] z-40 w-[340px] overflow-hidden rounded-[18px] border bg-popover text-popover-foreground shadow-[0_18px_50px_rgba(0,0,0,0.28),0_2px_6px_rgba(0,0,0,0.12)] animate-in fade-in-0 slide-in-from-bottom-3 duration-300 motion-reduce:animate-none">
      <div className="flex items-start gap-3 bg-brand/10 px-4 pt-4 pb-3.5">
        <ConnMark className={cn('size-11 shrink-0', phase === 'downloading' && 'motion-safe:animate-bounce')} />
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 role="status" className="font-semibold text-[15px] leading-tight">{title}</h2>
          <p className="mt-1 text-[13px] text-fg-2">
            {phase === 'offer' && `You have ${app.current}.`}
            {phase === 'downloading' && 'You can go on working.'}
            {phase === 'installing' && (INSTALLING[kind] || 'This takes a moment.')}
            {phase === 'handed' && handed.text}
            {phase === 'ready' && (busy ? 'An agent is still working. Restarting stops it.' : 'Restart to use it. Your chats are saved.')}
            {phase === 'failed' && updates.failed}
          </p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close" title="Close" className="-mt-1.5 -mr-2 size-7 shrink-0" onClick={onLater}>
          <XIcon className="size-4" />
        </Button>
      </div>

      {phase === 'downloading' && (
        <div className="px-4 pt-3.5">
          <Progress value={percent} className="h-2" aria-label="Download" />
          <div className="mt-1.5 flex justify-between text-[12px] text-fg-3 tabular-nums">
            <span>{mb(progress.received || 0)}{progress.total ? ` of ${mb(progress.total)}` : ''}</span>
            <span>{percent}%</span>
          </div>
        </div>
      )}

      {(phase === 'offer' || phase === 'downloading' || phase === 'ready') && news.length > 0 && (
        <ul className="flex flex-col gap-1.5 px-4 pt-3.5 text-[13px]">
          {news.map((line) => (
            <li key={line} className="flex gap-2">
              <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-brand" aria-hidden />
              <span className="line-clamp-2">{line}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-center gap-1.5 px-4 pt-3.5 pb-4">
        {phase === 'offer' && (app.asset ? (
          <Button className="flex-1" onClick={updates.updateNow}>
            Update now{app.asset.size ? <span className="font-normal opacity-70">{mb(app.asset.size)}</span> : null}
          </Button>
        ) : (
          <Button className="flex-1" onClick={updates.openPage}><ExternalLinkIcon /> Get it from the release page</Button>
        ))}
        {phase === 'offer' && <Button variant="ghost" onClick={onLater}>Later</Button>}
        {phase === 'installing' && (
          <Button className="flex-1" disabled><LoaderCircleIcon className="animate-spin" /> Installing</Button>
        )}
        {phase === 'ready' && (
          <>
            <Button className="flex-1" onClick={updates.relaunch}><RotateCcwIcon /> Restart now</Button>
            <Button variant="ghost" onClick={onLater}>Later</Button>
          </>
        )}
        {phase === 'handed' && <Button variant="outline" className="flex-1" onClick={updates.updateNow}>Open it again</Button>}
        {phase === 'failed' && (
          <>
            <Button className="flex-1" onClick={updates.updateNow}>Try again</Button>
            <Button variant="ghost" onClick={updates.openPage}>Release page</Button>
          </>
        )}
        {(phase === 'offer' || phase === 'downloading') && news.length > 0 && (
          <Button
            variant="ghost"
            className={cn('text-fg-2', phase === 'downloading' && 'flex-1')}
            onClick={() => window.connChat?.settings('updates')}>
            What's new
          </Button>
        )}
      </div>
    </section>
  );
}

/* The rail's button. It is there only while there is something to act on:
   checking lives in the app menu. */
export function UpdateButton() {
  const updates = useUpdates();
  const { settings, set } = useSettings();
  const open = updateCard.use() !== null;
  const phase = updatePhase(updates);
  const { app, restart } = updates;
  const wanted = settings?.startup.checkUpdates;
  const told = settings?.notices;
  const setUp = settings?.onboarding?.done !== false;

  // What it last came up for by itself, so it does so once per thing to say.
  const cameFor = useRef('');
  const [day, setDay] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setDay((n) => n + 1), 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!told || !setUp) return;
    if (restart?.ready) {
      if (cameFor.current === `restart ${restart.installed}`) return;
      cameFor.current = `restart ${restart.installed}`;
      updateCard.open();
      return;
    }
    if (!wanted || phase !== 'offer') return;
    if (told.app === app.latest && Date.now() - (told.appAt || 0) < DAY) return;
    updateCard.open();
  }, [told, setUp, wanted, phase, app.latest, restart?.ready, restart?.installed, day]);

  useEffect(() => window.conn.updates.onOpen?.(() => updateCard.open()), []);

  const later = useCallback(() => {
    updateCard.close();
    if (phase === 'offer') set({ notices: { app: app.latest, appAt: Date.now() } });
  }, [phase, app.latest, set]);

  if (!phase) return null;
  const percent = percentOf(updates.progress);
  const label = {
    offer: `Update to Conn ${app.latest}`,
    downloading: `Downloading Conn ${app.latest}, ${percent}%`,
    installing: 'Installing the update',
    handed: 'Finish the update',
    ready: 'Restart to update',
    failed: 'The update did not finish',
  }[phase];

  return (
    <>
      <Button
        data-slot="update-button"
        data-phase={phase}
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => (open ? later() : updateCard.open())}
        className={cn(
          'relative size-[36px] rounded-[10px] bg-brand p-0 text-primary-foreground hover:bg-brand/90 [&_svg:not([class*=size-])]:size-[18px]',
          phase === 'failed' && 'bg-failed hover:bg-failed/90',
        )}>
        {phase === 'offer' && !open && (
          <span aria-hidden className="absolute inset-0 rounded-[10px] bg-brand motion-safe:animate-ping [animation-duration:2.4s] opacity-30" />
        )}
        {phase === 'downloading' ? (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity=".3" strokeWidth="2.5" />
            <circle
              cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.5"
              strokeDasharray={2 * Math.PI * 9}
              strokeDashoffset={2 * Math.PI * 9 * (1 - percent / 100)}
              strokeLinecap="round" transform="rotate(-90 12 12)" />
          </svg>
        ) : phase === 'installing' ? <LoaderCircleIcon className="animate-spin" />
          : phase === 'ready' ? <RotateCcwIcon />
            : <ArrowUpIcon className="relative" />}
      </Button>
      {open && createPortal(<Card updates={updates} phase={phase} onLater={later} />, document.body)}
    </>
  );
}
