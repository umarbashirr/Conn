/* Above the chat box, when the folder has hooks, servers or settings of its
   own that Conn has left out: what they are, and the two answers. A chat works
   either way, so it asks once per folder and stays out of the way, except with
   an agent Conn will not start here untrusted (folder-trust.js). */
import { useEffect, useState } from 'react';
import { ShieldQuestionIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { toast } from '../shell/toast';

// Folders put off until Conn starts again, by what they had at the time.
const later = new Set();
const keyOf = (n) => JSON.stringify([n.dir, n.items, n.runsAnyway]);
const nameOf = (dir) => String(dir).split(/[/\\]/).filter(Boolean).pop() || dir;

// "a, b and c"
const listed = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);

function useTrustNotice(dir, provider, busy) {
  const [notice, setNotice] = useState(null);
  useEffect(() => {
    if (!dir) { setNotice(null); return undefined; }
    let live = true;
    const load = () => window.conn.trust.notice(dir, provider).then((n) => { if (live) setNotice(n); }).catch(() => {});
    load();
    const off = window.conn.trust.onChanged(load);
    return () => { live = false; off?.(); };
    // Read again when a turn ends, since the agent may have added one.
  }, [dir, provider, busy]);
  return [notice, setNotice];
}

export function TrustStrip({ dir, provider, busy }) {
  const [notice, setNotice] = useTrustNotice(dir, provider, busy);
  if (!notice || notice.dir !== dir || (!notice.runsAnyway && later.has(keyOf(notice)))) return null;
  const trust = async () => {
    const res = await window.conn.trust.grant(dir).catch((e) => ({ error: e.message }));
    if (res?.error) toast('Could not trust this folder', res.error);
    else setNotice(null);
  };
  return (
    <div data-slot="trust-strip" role="group" aria-label="Trust this folder" className="conn-rise mx-auto flex w-full max-w-[792px] items-start gap-2 px-4 pb-1.5">
      <ShieldQuestionIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 break-words text-[12px] text-muted-foreground" title={dir}>
        {nameOf(dir)} comes with {listed(notice.items)}.{' '}
        {notice.runsAnyway
          ? <span className="text-needs">{notice.runsAnyway} cannot leave a project's hooks off, so it does not start here until you trust the folder.</span>
          : 'Conn leaves these off until you trust the folder.'}
      </p>
      <Button size="xs" variant="outline" onClick={trust}>Trust this folder</Button>
      {!notice.runsAnyway && <Button size="xs" variant="ghost" onClick={() => { later.add(keyOf(notice)); setNotice(null); }}>Not now</Button>}
    </div>
  );
}
