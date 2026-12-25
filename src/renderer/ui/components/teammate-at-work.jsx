/* The foot of a teammate's chat while it works: its bot with what it is doing
   this moment, and under it the work itself, a live picture of the page it is
   on and what it has done this turn. The card stands in for the side panel, so
   it goes while that page is on screen there or in its own window. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { GlobeIcon, PanelRightOpenIcon } from 'lucide-react';

import { TeammateAvatar } from '@/components/teammate-avatar';
import { TypingBubble } from '@/components/typing-bubble';
import { activityOf } from '@/lib/messenger';
import { cn } from '@/lib/utils';
import { turnSteps } from '@/lib/work-progress';
import { getBrowserVersion, onScreen, poppedTab, previewOf, subscribeBrowser } from '../shell/browser-store.js';
import { getVersion as getLayoutVersion, subscribe as subscribeLayout } from '../shell/layout-store.js';
import { livePage, subscribeLivePage } from '../shell/live-page-store.js';
import { chatOfTab, getTabsVersion, revealTab, subscribeTabs } from '../shell/tabs-store.js';

const STEPS_SHOWN = 3;
const REFRESH_MS = 1000;

export function TeammateAtWork({ chat, teammate, items, since }) {
  const page = useSyncExternalStore(subscribeLivePage, () => livePage(chat));
  useSyncExternalStore(subscribeBrowser, getBrowserVersion);
  useSyncExternalStore(subscribeTabs, getTabsVersion);
  useSyncExternalStore(subscribeLayout, getLayoutVersion);

  // A page from an earlier turn is not what it is doing now.
  const tab = page && page.at >= since && chatOfTab(page.tab) !== null ? page.tab : null;
  const watching = !!tab && (onScreen() === tab || poppedTab() === tab);
  const site = previewOf(tab);
  const steps = turnSteps(items).slice(-STEPS_SHOWN);
  const showPage = !!tab && site.live;

  return (
    <>
      <TypingBubble
        avatar={<TeammateAvatar teammate={teammate} size={40} state="working" />}
        word={activityOf(items, { browserTool: page?.tool })}
        since={since} />
      {!watching && (showPage || steps.length > 0) && (
        <div data-teammate-work className="conn-in ml-12 w-[360px] max-w-[calc(100%-3rem)] overflow-hidden rounded-[14px] border border-line bg-sheet">
          {showPage && <LivePage key={tab} tab={tab} address={site.url} name={teammate.name} />}
          {steps.length > 0 && (
            <ol data-work-steps className={cn('flex flex-col gap-0.5 px-3 py-2 text-[13px] text-fg-2', showPage && 'border-line border-t')}>
              {steps.map((s, i) => (
                <li key={`${i}-${s.verb}`} className={cn('truncate', s.failed && 'text-failed', s.running && 'text-fg')} title={s.text}>
                  {s.text[0].toUpperCase() + s.text.slice(1)}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </>
  );
}

function LivePage({ tab, address, name }) {
  const picture = usePicture(tab);
  const host = address.split(/[/?#]/)[0];
  return (
    <button
      type="button"
      title="Open it in the side panel"
      aria-label={`${name} is on ${host}. Open it in the side panel`}
      onClick={() => revealTab(tab)}
      className="group block w-full cursor-pointer text-left">
      <span className="flex h-8 items-center gap-2 px-3 text-[12px] text-fg-3 group-hover:text-fg-2">
        <GlobeIcon className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{host}</span>
        <PanelRightOpenIcon className="size-3.5 shrink-0" />
      </span>
      <span className="block aspect-[16/10] w-full overflow-hidden border-line border-t bg-raised">
        {picture && <img data-live-page={tab} src={picture} alt="" draggable={false} className="size-full object-cover object-top" />}
      </span>
    </button>
  );
}

/* The page's picture, taken again a moment after the last one came back. Main
   answers null while the agent is mid-click, and the last picture stands. */
function usePicture(tab) {
  const [picture, setPicture] = useState(null);
  useEffect(() => {
    let timer = null;
    let gone = false;
    const take = async () => {
      const next = document.hidden ? null : await window.conn.browser.peek(tab).catch(() => null);
      if (gone) return;
      if (next) setPicture(next);
      timer = setTimeout(take, REFRESH_MS);
    };
    take();
    return () => { gone = true; clearTimeout(timer); };
  }, [tab]);
  return picture;
}
