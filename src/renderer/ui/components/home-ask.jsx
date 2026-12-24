/* Home's own box: pick a teammate, say what you want done, and it starts on
   it in a new conversation while you stay on Home, where its card says how it
   is going. Anything longer to say belongs in its chat, one click away. */
import { useRef, useState } from 'react';
import { ArrowUpIcon, CheckIcon, ChevronDownIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { welcomeSuggestions } from '@/components/teammate-welcome';
import { cn } from '@/lib/utils';
import { liveChat } from '../shell/rail-store';
import { toast } from '../shell/toast';

const TO_KEY = 'conn.home.to';

// Half a request outlives a look at another page, as a chat's draft does.
let kept = '';

export function HomeAsk({ team }) {
  const [to, setTo] = useState(() => localStorage.getItem(TO_KEY));
  const [text, setText] = useState(kept);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);
  const box = useRef(null);
  // Whoever was asked last; before that the lead, whose job is handing out work.
  const mate = team.find((t) => t.id === to) || team.find((t) => t.lead) || team[0];
  if (!mate) return null;

  // The line under the box follows the chat until something else is typed.
  const chat = sent && liveChat(sent.chat);
  const said = !chat ? 'has it' : chat.waiting ? 'needs you' : chat.failed ? 'could not finish' : !chat.busy && chat.reply ? 'has answered' : 'is on it';

  const write = (words) => {
    kept = words;
    setText(words);
    if (words) setSent(null);
  };
  const pick = (t) => {
    localStorage.setItem(TO_KEY, t.id);
    setTo(t.id);
  };
  const send = async () => {
    const words = text.trim();
    if (!words || busy) return;
    setBusy(true);
    try {
      const chat = await window.connChat?.assign?.(mate, words);
      // Without a chat the words stay in the box; the folder's own toast says why.
      if (chat) {
        write('');
        setSent({ chat, name: mate.name });
      }
    } catch (e) {
      toast(`Could not send that to ${mate.name}`, e.message);
    }
    setBusy(false);
    box.current?.focus();
  };

  return (
    <section data-slot="home-ask" data-to={mate.id} style={tintStyle(mate)} className="mb-8">
      <div className="flex min-w-0 items-end gap-2 rounded-[14px] border border-line bg-raised p-2 transition-colors focus-within:border-tm/60">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-slot="home-ask-to"
              aria-label={`To ${mate.name}. Pick another teammate`}
              className="flex h-9 max-w-[180px] shrink-0 items-center gap-2 rounded-full pr-2.5 pl-1.5 transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-hover">
              <TeammateAvatar teammate={mate} size={26} />
              <span className="truncate font-medium text-[13px]">{mate.name}</span>
              <ChevronDownIcon className="size-3.5 shrink-0 text-fg-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 min-w-60">
            {team.map((t) => (
              <DropdownMenuItem key={t.id} data-home-to={t.id} onSelect={() => pick(t)}>
                <TeammateAvatar teammate={t} size={24} />
                <span className="min-w-0 flex-1 truncate">
                  {t.name}
                  {t.role && <span className="text-fg-3"> · {t.role}</span>}
                </span>
                {t.id === mate.id && <CheckIcon />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <textarea
          ref={box}
          rows={1}
          value={text}
          data-slot="home-ask-text"
          aria-label={`Ask ${mate.name} to do something`}
          placeholder={`What should ${mate.name} do?`}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur(); return; }
            // An input method's Enter picks a word; it does not send.
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
          className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none bg-transparent py-2 text-[14px] text-fg leading-5 outline-none placeholder:text-fg-3" />
        <Button
          size="icon"
          aria-label={`Send to ${mate.name}`}
          title={`Send to ${mate.name}`}
          disabled={!text.trim() || busy}
          onClick={send}
          className="size-9 shrink-0 rounded-full bg-tm text-on-tm hover:bg-tm/90">
          <ArrowUpIcon />
        </Button>
      </div>
      <div className="mt-2 flex min-h-7 min-w-0 flex-wrap items-center gap-1.5 px-0.5">
        {sent ? (
          <p role="status" data-slot="home-ask-sent" className="flex items-center gap-1.5 text-[13px] text-fg-2">
            {said !== 'could not finish' && said !== 'needs you' && <CheckIcon className="size-3.5 text-working" aria-hidden />}
            {sent.name} {said}.
            <Button size="xs" variant="link" className="h-6 px-1 text-fg" onClick={() => window.connChat?.open(chat || { key: sent.chat })}>
              Open the chat
            </Button>
          </p>
        ) : welcomeSuggestions(mate).map((p) => (
          <Button
            key={p}
            size="xs"
            variant="outline"
            data-home-suggestion={p}
            className={cn('h-7 rounded-full px-3 text-[12px] text-fg-2', text && 'invisible')}
            onClick={() => { write(p); box.current?.focus(); }}>
            {p.trimEnd().replace(/,$/, '…')}
          </Button>
        ))}
      </div>
    </section>
  );
}
