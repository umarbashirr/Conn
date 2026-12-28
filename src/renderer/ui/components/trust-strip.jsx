/* A folder nobody has trusted yet: the sign in the chat's header, there as
   long as it is so, and the line above the chat box, there until the person
   has answered. An agent Conn cannot start here keeps the line. Both open the
   question itself (trust-dialog.jsx). */
import { ShieldAlertIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { answered, trustModal, useTrust } from '../shell/trust-store';

const nameOf = (dir) => String(dir).split(/[/\\]/).filter(Boolean).pop() || dir;

export function RestrictedSign({ dir }) {
  const notice = useTrust();
  if (!notice || notice.dir !== dir) return null;
  return (
    <button
      type="button"
      data-slot="restricted-sign"
      title={`${nameOf(dir)} is not trusted. Click to see what is off.`}
      onClick={() => trustModal.open()}
      className="ml-1 flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-needs/12 px-2 font-medium text-[12px] text-needs transition-colors hover:bg-needs/20">
      <ShieldAlertIcon aria-hidden="true" className="size-3.5" />
      Restricted
    </button>
  );
}

export function TrustStrip({ dir }) {
  const notice = useTrust();
  if (!notice || notice.dir !== dir || (!notice.runsAnyway && answered(notice))) return null;
  return (
    <div data-slot="trust-strip" role="group" aria-label="Restricted folder" className="conn-rise mx-auto flex w-full max-w-[792px] items-center gap-2 px-4 pb-1.5">
      <ShieldAlertIcon aria-hidden="true" className="size-3.5 shrink-0 text-needs" />
      <p className="min-w-0 flex-1 text-[12.5px] text-fg-2" title={dir}>
        {notice.runsAnyway
          ? `${notice.runsAnyway} does not start in ${nameOf(dir)} until you trust the folder. Another agent works.`
          : `${nameOf(dir)} is restricted: its own hooks, servers and settings are off.`}
      </p>
      <Button size="xs" variant="outline" onClick={() => trustModal.open()}>Review</Button>
    </div>
  );
}
