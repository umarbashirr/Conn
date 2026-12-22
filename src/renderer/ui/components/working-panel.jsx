// The floor of the chat: what is still working, and the way back down. The
// row that started a subagent or a background shell scrolls away while it is
// still going, so the pill sits where the reader is already looking, says how
// many are, and opens them in the Background tab beside the chat.
import { ConversationScrollButton } from '@/components/ai-elements/conversation';
import { Spinner } from '@/components/subagent-glyph';
import { Button } from '@/components/ui/button';
import { nameOf } from '@/lib/subagents';
import { cn } from '@/lib/utils';

export function ChatFloor({ agents, streaming, onOpen }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 mx-auto flex w-full max-w-[792px] flex-col gap-2 px-4">
      <div className={cn('flex items-center gap-2', !agents.length && 'justify-center')}>
        {agents.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            data-slot="working-pill"
            title={`${agents.map(nameOf).join('\n')}\n\nOpen in the Background tab`}
            onClick={onOpen}
            // Its hover tint is laid over the solid fill: the button's own is
            // see-through, and the row behind showed through the words.
            className="conn-rise pointer-events-auto h-9 gap-2 rounded-full bg-background px-3 font-normal hover:bg-background hover:bg-[linear-gradient(hsl(var(--hover)),hsl(var(--hover)))] dark:bg-background dark:hover:bg-background">
            <Spinner className="text-working" />
            Working
            <span className="tabular-nums text-muted-foreground">{agents.length}</span>
          </Button>
        )}
        <ConversationScrollButton streaming={streaming} className="pointer-events-auto static translate-x-0" />
      </div>
    </div>
  );
}
