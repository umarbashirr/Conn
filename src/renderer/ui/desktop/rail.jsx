/* The teammate rail (docs/plans/desktop/plan.md D3): a column of teammate
   faces on the screen's edge, in the desktop's order, each with a dot for
   working, needs you or failed. Hovering one says its name and line; its
   menu takes it off the rail. Clicking one opens a small floating chat with
   it beside the rail: its latest conversation, drawn the way the app's
   messenger draws it, and a composer that sends through the `send` action.
   Esc, a click outside, or the face again closes it. `+` opens Conn on the
   bot designer.

   What it draws is the team view main pushes (useDesktop); a conversation
   is read through the `history` action whenever its teammate's row changes. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpIcon, EyeOffIcon, MaximizeIcon, PlusIcon, XIcon } from 'lucide-react';
import { replay } from '../../../shared/replay';
import { COLORS, splitInstructions } from '../../../shared/teammate.js';
import { messengerRows } from '@/lib/messenger';
import { Streamdown } from 'streamdown';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';
import { act, focusOverlay, useDesktop } from './use-desktop.js';

const FACE = 40;
const CHAT_W = 360;
const CHAT_H = 520;
const GAP = 10;

// The team view's word for a teammate's state, as the avatar's.
const AVATAR_STATE = { working: 'working', needs: 'waiting', failed: 'failed' };
const STATE_WORD = { working: 'Working', needs: 'Needs you', failed: 'Failed' };

/* The team view sends a teammate's colour as its hex; the avatar and the
   tint take the colour's id. */
const BY_HEX = new Map(COLORS.map((c) => [c.hex.toLowerCase(), c.id]));
const asTeammate = (t) => ({ ...t, color: BY_HEX.get(String(t.color).toLowerCase()) || t.color });

export function TeammateRail() {
  const s = useDesktop();
  const [open, setOpen] = useState(null); // { id, y }: whose chat, beside which face
  const [hover, setHover] = useState(null); // { id, y }
  const hidden = useMemo(() => new Set(s?.prefs?.railHidden || []), [s?.prefs?.railHidden]);
  const mates = useMemo(() => (s?.team?.teammates || []).filter((t) => !hidden.has(t.id)).map(asTeammate), [s?.team?.teammates, hidden]);
  const shown = open && mates.find((t) => t.id === open.id);
  const close = useCallback(() => setOpen(null), []);

  // A teammate that left the team, or the rail, takes its chat with it.
  useEffect(() => { if (open && !shown) setOpen(null); }, [open, shown]);

  if (!s || s.hidden) return null;
  const left = s.prefs?.edge === 'left';
  const faceY = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
  const toggle = (t, el) => setOpen((o) => (o?.id === t.id ? null : { id: t.id, y: faceY(el) }));
  const tip = hover && !open && mates.find((t) => t.id === hover.id);

  return (
    <div
      data-slot="teammate-rail-canvas"
      // The whole canvas holds the keyboard while the chat is open: a click on
      // a reply or a button in it is not a click away.
      data-keep-focus
      tabIndex={-1}
      className={cn('relative flex h-screen w-screen items-center outline-none', left ? 'justify-start' : 'justify-end')}>
      <Strip left={left}>
        {mates.map((t) => (
          <Face
            key={t.id}
            teammate={t}
            current={open?.id === t.id}
            onOpen={(el) => toggle(t, el)}
            onHover={(el) => setHover(el ? { id: t.id, y: faceY(el) } : null)} />
        ))}
        <button
          type="button"
          data-slot="rail-new-teammate"
          title="New teammate"
          aria-label="New teammate"
          onClick={() => act('open', { designer: true })}
          className={cn(SEAT, 'text-fg-3 hover:text-white')}>
          <PlusIcon className="size-4" />
        </button>
      </Strip>
      {tip && <HoverCard teammate={tip} y={hover.y} left={left} />}
      {shown && <FloatingChat key={shown.id} teammate={shown} y={open.y} left={left} onClose={close} />}
    </div>
  );
}

/* The strip is fused to the screen edge: one path, rounded on the inner
   side, with a concave ear at the top and bottom where it meets the edge.
   It is drawn for the right edge and mirrored for the left. The ears hang
   EAR px outside the seats, so the box main cuts the window to holds them. */
const STRIP_W = 64;
const EAR = 16;
const stripPath = (h) => {
  const w = STRIP_W;
  const r = w / 2;
  const b = h + EAR; // where the body ends, below the top ear
  return [
    `M ${w} 0`,
    `A ${EAR} ${EAR} 0 0 1 ${w - EAR} ${EAR}`,
    `L ${r} ${EAR}`,
    `A ${r} ${r} 0 0 0 0 ${EAR + r}`,
    `L 0 ${b - r}`,
    `A ${r} ${r} 0 0 0 ${r} ${b}`,
    `L ${w - EAR} ${b}`,
    `A ${EAR} ${EAR} 0 0 1 ${w} ${b + EAR}`,
    'Z',
  ].join(' ');
};

// A seat on the strip; how it grows and shrinks is .dock-seat in desktop.css.
const SEAT = 'dock-seat relative grid size-11 shrink-0 cursor-pointer place-items-center rounded-full';

function Strip({ left, children }) {
  const seats = useRef(null);
  const [h, setH] = useState(0);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = seats.current;
    const fit = () => { setH(el.offsetHeight); setOver(el.scrollHeight > el.clientHeight + 1); };
    const sizes = new ResizeObserver(fit);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  return (
    <div data-shape className="relative flex max-h-full shrink-0 flex-col" style={{ width: STRIP_W, paddingBlock: EAR }}>
      {h > 0 && (
        <svg
          aria-hidden
          width={STRIP_W}
          height={h + 2 * EAR}
          className={cn('pointer-events-none absolute inset-0', left && '-scale-x-100')}>
          <path d={stripPath(h)} fill="var(--dock)" />
        </svg>
      )}
      <nav
        ref={seats}
        data-slot="teammate-rail"
        data-overflow={over || undefined}
        aria-label="Teammates"
        className="dock-strip relative flex min-h-0 flex-col items-center gap-2.5 overflow-y-auto p-2.5 [scrollbar-width:none]">
        {children}
      </nav>
    </div>
  );
}

function Face({ teammate: t, current, onOpen, onHover }) {
  const ref = useRef(null);
  const dot = t.state === 'working' ? 'bg-working motion-safe:animate-pulse' : t.state === 'needs' ? 'bg-needs' : null;
  return (
    <ContextMenu modal={false} onOpenChange={(on) => { if (on) onHover(null); }}>
      <ContextMenuTrigger asChild>
        <button
          ref={ref}
          type="button"
          data-rail-teammate={t.id}
          data-state={t.state}
          aria-label={`${t.name}${STATE_WORD[t.state] ? `, ${STATE_WORD[t.state].toLowerCase()}` : ''}`}
          aria-pressed={current}
          onClick={() => onOpen(ref.current)}
          onMouseEnter={() => onHover(ref.current)}
          onMouseLeave={() => onHover(null)}
          className={SEAT}>
          <TeammateAvatar teammate={t} size={FACE} state={AVATAR_STATE[t.state] || 'idle'} />
          {dot && (
            <span
              data-slot="rail-dot"
              data-dot={t.state}
              className={cn('absolute top-0.5 right-0.5 size-2.5 rounded-full ring-2 ring-(--dock)', dot)} />
          )}
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent data-shape className="min-w-40">
        <ContextMenuItem onSelect={() => act('open', t.chat ? { chat: t.chat } : {})}>
          <MaximizeIcon />Open in Conn
        </ContextMenuItem>
        <ContextMenuItem data-slot="rail-hide" onSelect={() => act('hideTeammate', { teammate: t.id })}>
          <EyeOffIcon />Hide from the rail
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

// Beside the strip, on the screen side, level with the face.
const besideRail = (left) => (left ? { left: STRIP_W + GAP } : { right: STRIP_W + GAP });

function HoverCard({ teammate: t, y, left }) {
  return (
    <div
      data-shape
      data-slot="rail-hover"
      className="absolute w-60 -translate-y-1/2 rounded-[14px] bg-(--dock) px-3 py-2 shadow-[0_8px_24px_rgb(0_0_0/.3)]"
      style={{ top: y, ...besideRail(left) }}>
      <div className="flex items-center gap-1.5 text-[13px]">
        <span className="truncate font-medium text-fg">{t.name}</span>
        {STATE_WORD[t.state] && (
          <span className={cn('shrink-0 text-[12px]', t.state === 'needs' ? 'text-needs' : t.state === 'failed' ? 'text-failed' : 'text-working')}>
            · {STATE_WORD[t.state]}
          </span>
        )}
      </div>
      {t.line && <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-fg-2">{t.line}</p>}
    </div>
  );
}

/* The conversation the chat shows: the one the team view says is the
   teammate's now, or after a send the one it went to. Read again whenever
   the teammate's row changes (a step, a reply, a card). */
function useConversation(t) {
  const [conv, setConv] = useState(null);
  const [session, setSession] = useState(t.session || null);
  const beat = `${t.state}|${t.line}|${t.at}|${t.session}|${t.chat}`;
  useEffect(() => {
    let live = true;
    act('history', { teammate: t.id, ...(session && { session }) }).then((r) => {
      if (!live) return;
      // A read that fails says so, rather than leaving Loading up for good.
      if (!r || r.error) { setConv((c) => c || { error: r?.error || 'Could not read this chat.', messages: [] }); return; }
      setConv(r);
      if (r.session) setSession(r.session);
    }, () => { if (live) setConv((c) => c || { error: 'Could not read this chat.', messages: [] }); });
    return () => { live = false; };
  }, [t.id, session, beat]);
  return [conv, setConv, setSession];
}

function FloatingChat({ teammate: t, y, left, onClose }) {
  const [conv, setConv, setSession] = useConversation(t);
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState([]); // what was sent and is not in the transcript yet
  const [error, setError] = useState('');
  const field = useRef(null);
  const list = useRef(null);
  const busy = t.state === 'working';

  const rows = useMemo(() => {
    const items = replay(conv?.messages || [], null);
    return messengerRows(items, { busy: false }).rows.filter((r) => r.kind === 'person' || r.kind === 'bot' || r.kind === 'error');
  }, [conv?.messages]);
  const said = useMemo(() => new Set(rows.filter((r) => r.kind === 'person').map((r) => splitInstructions(r.item.text || '').text.trim())), [rows]);
  const waiting = sent.filter((x) => !said.has(x.trim()));

  // Open, it takes the keyboard for its composer; closed, it gives it back.
  useEffect(() => {
    field.current?.focus();
    return () => { focusOverlay(false); };
  }, []);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [rows.length, waiting.length, busy]);
  // Esc, or the keyboard going to another app (a click outside), closes it.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    const onBlur = () => onClose();
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => { document.removeEventListener('keydown', onKey); window.removeEventListener('blur', onBlur); };
  }, [onClose]);

  const submit = async () => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    setError('');
    setSent((x) => [...x, text]);
    const to = conv?.chat ? { chat: conv.chat, ...(conv.session && { session: conv.session }) } : {};
    const res = await act('send', { text, teammate: t.id, ...to });
    if (res?.error) {
      setError(res.error);
      setSent((x) => x.filter((v) => v !== text));
      setDraft(text);
      return;
    }
    // A new conversation: follow it, by its chat until it has a session.
    if (!conv?.chat && res.chat) {
      setConv((c) => ({ ...(c || { messages: [] }), chat: res.chat, session: res.sessionId || null }));
      if (res.sessionId) setSession(res.sessionId);
    }
  };

  const height = Math.min(CHAT_H, window.innerHeight - 16);
  const top = Math.max(8, Math.min(y - height / 2, window.innerHeight - height - 8));
  // The card grows out of the face that opened it.
  const origin = `${left ? 0 : '100%'} ${Math.round(y - top)}px`;
  return (
    <section
      data-shape
      data-slot="rail-chat"
      data-teammate={t.id}
      aria-label={`Chat with ${t.name}`}
      className="absolute"
      style={{ width: CHAT_W, height, top, ...besideRail(left), ...tintStyle(t) }}>
      {/* The motion is on an inner box: main cuts the window to the outer
          one's box, which a scale would shrink while it is measured. */}
      <div
        className="dock-card flex size-full flex-col overflow-hidden rounded-[24px] bg-(--dock) shadow-[0_16px_48px_rgb(0_0_0/.35)]"
        style={{ transformOrigin: origin }}>
        <header className="flex items-center gap-2.5 pt-3 pr-3 pb-2 pl-4">
          <TeammateAvatar teammate={t} size={32} state={AVATAR_STATE[t.state] || 'idle'} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold text-fg">{t.name}</div>
            <div className={cn('truncate text-[12px]', t.state === 'needs' ? 'text-needs' : t.state === 'failed' ? 'text-failed' : 'text-fg-3')}>
              {busy ? `${t.line || 'Working'}…` : STATE_WORD[t.state] || t.role || 'Teammate'}
            </div>
          </div>
          <button
            type="button"
            title="Open in Conn"
            aria-label="Open in Conn"
            data-slot="rail-chat-open"
            onClick={() => act('open', conv?.chat ? { chat: conv.chat } : {})}
            className={ICON_BUTTON}>
            <MaximizeIcon className="size-4" />
          </button>
          <button
            type="button"
            title="Close"
            aria-label="Close"
            data-slot="rail-chat-close"
            onClick={onClose}
            className={ICON_BUTTON}>
            <XIcon className="size-4" />
          </button>
        </header>

        <div ref={list} data-slot="rail-chat-messages" className="dock-messages flex min-h-0 flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto px-4 pt-2 pb-3 select-text">
          {!rows.length && !waiting.length && (
            <p className="m-auto max-w-[220px] text-center text-[13px] text-fg-3">
              {conv?.error || (conv ? `Say hello to ${t.name}.` : 'Loading…')}
            </p>
          )}
          {rows.map((r) => <ChatRow key={r.id} row={r} teammate={t} />)}
          {waiting.map((text, i) => <PersonBubble key={`sent-${i}`} text={text} pending />)}
          {busy && (
            <div data-slot="rail-chat-typing" aria-label={`${t.name} is ${(t.line || 'working').toLowerCase()}`} className={cn(BUBBLE, 'dock-bot self-start py-3')}>
              <span className="dock-typing" aria-hidden><span /><span /><span /></span>
            </div>
          )}
          {t.state === 'needs' && (
            <button
              type="button"
              data-slot="rail-chat-needs"
              onClick={() => act('open', t.chat ? { chat: t.chat } : {})}
              className="cursor-pointer rounded-[16px] border border-needs/40 bg-needs/10 px-3 py-2 text-left text-[13px] text-fg">
              {t.line || 'Waiting on you'} <span className="text-fg-2">· Answer in Conn</span>
            </button>
          )}
        </div>

        <form
          className="mx-3 mt-2 mb-3 flex min-h-10 items-end gap-2 rounded-[22px] border border-white/5 bg-(--dock-field) transition-colors focus-within:border-white/25"
          onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <textarea
            ref={field}
            data-slot="rail-chat-input"
            rows={1}
            value={draft}
            placeholder={`Message ${t.name}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
            className="field-sizing-content max-h-28 flex-1 resize-none bg-transparent py-[9px] pl-4 text-[14px] leading-[20px] text-fg outline-none placeholder:text-fg-3" />
          <button
            type="submit"
            aria-label="Send"
            data-slot="rail-chat-send"
            disabled={!draft.trim()}
            className="m-1.5 grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-tm text-on-tm transition-colors disabled:cursor-default disabled:bg-white/8 disabled:text-fg-3">
            <ArrowUpIcon className="size-4" />
          </button>
        </form>
        {error && <p role="alert" className="-mt-1 px-4 pb-3 text-[12px] text-failed">{error}</p>}
      </div>
    </section>
  );
}

// Both sides of the chat are bubbles; the person's in the teammate's colour.
const BUBBLE = 'max-w-[85%] rounded-[20px] px-3 py-2 text-[14px] leading-[1.55] [overflow-wrap:anywhere]';
const ICON_BUTTON = 'grid size-[30px] shrink-0 cursor-pointer place-items-center rounded-full text-fg-3 transition-colors hover:bg-(--dock-hover) hover:text-white';

function PersonBubble({ text, pending = false }) {
  return (
    <div data-rail-row="person" data-pending={pending || undefined} className={cn(BUBBLE, 'self-end bg-tm whitespace-pre-wrap text-on-tm', pending && 'opacity-70')}>
      {text}
    </div>
  );
}

// The header says who is talking, so a reply carries no name line.
function ChatRow({ row, teammate }) {
  if (row.kind === 'person') return <PersonBubble text={splitInstructions(row.item.text || '').text} />;
  if (row.kind === 'error') {
    return <p data-rail-row="error" className="text-[13px] text-failed">{teammate.name} could not reply · {row.item.turnError?.message || row.item.text}</p>;
  }
  return (
    <div data-rail-row="bot" className={cn(BUBBLE, 'dock-bot min-w-0 self-start text-fg')}>
      {/* Streamdown as the app's MessageResponse draws it, without the
          app's link and shell handlers, which need Conn's window. */}
      <Streamdown className="size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0" linkSafety={{ enabled: false }}>{row.item.text}</Streamdown>
    </div>
  );
}
