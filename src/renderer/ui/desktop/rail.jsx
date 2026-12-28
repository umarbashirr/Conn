/* The teammate rail (docs/plans/desktop/plan.md D3): a column of teammate
   faces on the screen's edge, in the desktop's order, each with a dot for
   working, needs you or failed. Hovering one says its name and line; its
   menu takes it off the rail. Clicking one opens a small floating chat with
   it beside the rail: one of its conversations (a switcher under its name
   picks which), drawn the way the app's messenger draws it, and a composer
   that sends through the `send` action. Esc, a click outside, or the face
   again closes it. `+` opens Conn on the bot designer.

   The strip, the card's background and a neck between them are one liquid
   shape fused to the screen edge (Goo, Liquid, Blob); the faces and the
   chat are drawn over it.

   What it draws is the team view main pushes (useDesktop); a conversation
   is read through the `history` action whenever its teammate's row changes. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, EllipsisIcon, EyeOffIcon, MaximizeIcon, PlusIcon, XIcon } from 'lucide-react';
import { replay } from '../../../shared/replay';
import { COLORS, splitInstructions } from '../../../shared/teammate.js';
import { messengerRows } from '@/lib/messenger';
import { Streamdown } from 'streamdown';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { act, focusOverlay, useDesktop } from './use-desktop.js';

const FACE = 40;

// The team view's word for a teammate's state, as the avatar's.
const AVATAR_STATE = { working: 'working', needs: 'waiting', failed: 'failed' };
const STATE_WORD = { working: 'Working', needs: 'Needs you', failed: 'Failed' };

/* The team view sends a teammate's colour as its hex; the avatar and the
   tint take the colour's id. */
const BY_HEX = new Map(COLORS.map((c) => [c.hex.toLowerCase(), c.id]));
const asTeammate = (t) => ({ ...t, color: BY_HEX.get(String(t.color).toLowerCase()) || t.color });

export function TeammateRail() {
  const s = useDesktop();
  const [open, setOpen] = useState(null); // { id, y, closing }: whose chat, beside which face
  const [hover, setHover] = useState(null); // { id, y }
  const strip = useRef(null);
  // Where the strip sits down the edge, 0 to 1: the saved place, or where the
  // grip is while it is being dragged.
  const [dragY, setDragY] = useState(null);
  const saved = s?.prefs?.railY;
  const railY = dragY ?? (typeof saved === 'number' ? saved : 0.5);
  const [stripH, setStripH] = useState(0);
  const offset = stripH ? Math.round((railY - 0.5) * Math.max(0, window.innerHeight - stripH)) : 0;
  const span = useSpan(strip, !!s && !s.hidden, offset, setStripH);
  const hidden = useMemo(() => new Set(s?.prefs?.railHidden || []), [s?.prefs?.railHidden]);
  const mates = useMemo(() => (s?.team?.teammates || []).filter((t) => !hidden.has(t.id)).map(asTeammate), [s?.team?.teammates, hidden]);
  const shown = open && mates.find((t) => t.id === open.id);
  // Closing plays the card back into its face first; `settle` drops it after.
  const close = useCallback(() => setOpen((o) => o && { ...o, closing: true }), []);
  const settle = useCallback(() => setOpen((o) => (o?.closing ? null : o)), []);

  // A teammate that left the team, or the rail, takes its chat with it.
  useEffect(() => { if (open && !shown) setOpen(null); }, [open, shown]);

  if (!s || s.hidden) return null;
  const left = s.prefs?.edge === 'left';
  const faceY = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
  const toggle = (t, el) => setOpen((o) => (o?.id === t.id && !o.closing ? { ...o, closing: true } : { id: t.id, y: faceY(el) }));
  const tip = hover && !open && mates.find((t) => t.id === hover.id);
  const card = shown && cardRect(open.y, left);

  return (
    <div
      data-slot="teammate-rail-canvas"
      // The whole canvas holds the keyboard while the chat is open: a click on
      // a reply or a button in it is not a click away.
      data-keep-focus
      tabIndex={-1}
      className={cn('relative flex h-screen w-screen items-center outline-none', left ? 'justify-start' : 'justify-end')}>
      <Goo />
      {span && (
        <Liquid left={left} span={span}>
          {card && <Blob key={shown.id} left={left} card={card} y={open.y} closing={!!open.closing} onClosed={settle} />}
        </Liquid>
      )}
      <Strip
        left={left}
        boxRef={strip}
        offset={offset}
        grip={(
          <Grip
            stripH={stripH}
            y={railY}
            onStart={() => setOpen(null)}
            onMove={setDragY}
            onEnd={(y) => { act('railY', { y }); setDragY(null); }} />
        )}>
        {mates.map((t) => (
          <Face
            key={t.id}
            teammate={t}
            current={open?.id === t.id && !open.closing}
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
      {card && <FloatingChat key={shown.id} teammate={shown} card={card} left={left} closing={!!open.closing} onClose={close} />}
    </div>
  );
}

/* The dock is one liquid piece: the strip, the card's background and a neck
   between them are plain shapes in one layer under a goo filter. The blur
   spreads each shape's alpha and the matrix cuts it back to a hard edge at
   about half, so shapes that come within a blur's reach melt into each other
   with smooth fillets, and ones further apart stay apart. One fill, so the
   colours are untouched. What sits on top (faces, the chat) is drawn
   outside the filter and stays sharp. */
function Goo() {
  return (
    <svg aria-hidden width="0" height="0" className="absolute">
      <filter id="dock-goo" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceGraphic" stdDeviation="9" />
        <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -11" />
      </filter>
    </svg>
  );
}

/* The strip's geometry. Seats are 44 with 40px faces, 54 apart, 10 in from
   the strip's sides. Each end tapers into the screen edge along an S curve
   about FLARE long, so the strip seems to pour out of the edge rather than
   sit on it. The curve starts TIP in from the box main cuts the window to,
   so the blur's spill at the very tip stays inside it. */
const STRIP_W = 64;
const FLARE = 40;
const TIP = 8;
const SEAT_R = 22;
// The card, its gap to the strip, and the room around it for its overshoot.
const CARD_W = 380;
const CARD_H = 560;
const CARD_R = 24;
const GAP = 18;
const PAD = 8;
const NECK = 12;
/* The liquid layer runs this far past the window on every side, so the blur
   never meets a window edge: a shape that runs off the screen edge stays
   full to it. */
const BLEED = 40;

// Where the card sits: beside the strip, level with the face, inside the window.
function cardRect(y, left) {
  const h = Math.min(CARD_H, window.innerHeight - 2 * PAD);
  const top = Math.max(PAD, Math.min(y - h / 2, window.innerHeight - h - PAD));
  const x = left ? STRIP_W + GAP : window.innerWidth - STRIP_W - GAP - CARD_W;
  return { x, y: top, w: CARD_W, h, r: CARD_R };
}

// The strip for the right edge (the edge at x = STRIP_W), as one path.
const stripPath = (h) => {
  const w = STRIP_W;
  const a = TIP;
  const m = (TIP + FLARE) / 2;
  return [
    `M ${w} ${a}`,
    `C ${w} ${m} 0 ${m} 0 ${FLARE}`,
    `L 0 ${h - FLARE}`,
    `C 0 ${h - m} ${w} ${h - m} ${w} ${h - a}`,
    'Z',
  ].join(' ');
};

// The strip box's top and height in the window, kept as it resizes or moves
// (`offset` is where the grip put it).
function useSpan(ref, on, offset, onHeight) {
  const [span, setSpan] = useState(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return undefined;
    const fit = () => {
      const r = el.getBoundingClientRect();
      onHeight?.(r.height);
      setSpan((s) => (s && s.top === r.top && s.height === r.height ? s : { top: r.top, height: r.height }));
    };
    const sizes = new ResizeObserver(fit);
    sizes.observe(el);
    window.addEventListener('resize', fit);
    fit();
    return () => { sizes.disconnect(); window.removeEventListener('resize', fit); };
  }, [ref, on, offset, onHeight]);
  return span;
}

// Drawn for the right edge and mirrored for the left; a rect past the edge
// keeps the blur from thinning the strip where it meets the screen, so each
// flare runs into the edge to a point.
function Liquid({ left, span, children }) {
  const w = STRIP_W + BLEED;
  return (
    <div aria-hidden data-slot="rail-liquid" className="dock-liquid pointer-events-none absolute" style={{ inset: -BLEED }}>
      <svg
        width={w}
        height={span.height}
        className={cn('absolute', left && '-scale-x-100')}
        style={{ top: span.top + BLEED, left: left ? 0 : window.innerWidth + BLEED - STRIP_W }}>
        <path d={stripPath(span.height)} fill="var(--dock)" />
        <rect x={STRIP_W} y={TIP} width={BLEED} height={span.height - 2 * TIP} fill="var(--dock)" />
      </svg>
      {children}
    </div>
  );
}

/* The card's background and the neck that ties it to the open face. Opening,
   the face's circle stretches out across the gap to the card's width, then
   grows to its height and settles past it and back; closing, it runs back
   into the face. Positions are in the liquid layer, BLEED in from the window. */
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPRING = 'cubic-bezier(.3, 1.15, .5, 1)';
const place = (r) => ({ left: `${r.x + BLEED}px`, top: `${r.y + BLEED}px`, width: `${r.w}px`, height: `${r.h}px`, borderRadius: `${r.r}px` });

function Blob({ left, card, y, closing, onClosed }) {
  const bg = useRef(null);
  const neck = useRef(null);
  const cx = left ? STRIP_W / 2 : window.innerWidth - STRIP_W / 2;
  const seat = { x: cx - SEAT_R, y: y - SEAT_R, w: 2 * SEAT_R, h: 2 * SEAT_R, r: SEAT_R };
  // The neck runs from inside the strip to inside the card, at the face's height.
  const ny = Math.max(card.y + CARD_R, Math.min(y, card.y + card.h - CARD_R)) - NECK / 2;
  const bar = { x: left ? STRIP_W - 12 : card.x + card.w - 12, y: ny, w: GAP + 24, h: NECK, r: NECK / 2 };

  useLayoutEffect(() => {
    if (reduced()) { if (closing) onClosed(); return undefined; }
    if (!closing) {
      const pill = { ...seat, x: card.x, w: card.w };
      const over = { x: card.x - 4, y: card.y - 6, w: card.w + 8, h: card.h + 12, r: CARD_R };
      const grow = bg.current.animate([
        { ...place(seat), easing: 'cubic-bezier(.2, .8, .3, 1)' },
        { ...place(pill), offset: 0.4, easing: SPRING },
        { ...place(over), offset: 0.82, easing: 'ease-in-out' },
        place(card),
      ], { duration: 460 });
      const reach = neck.current.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: 140, easing: 'ease-out' });
      return () => { grow.cancel(); reach.cancel(); };
    }
    const back = bg.current.animate([place(card), place(seat)], { duration: 200, easing: 'cubic-bezier(.4, 0, .8, .4)', fill: 'forwards' });
    const pull = neck.current.animate([{ transform: 'none' }, { transform: 'scaleX(0)' }], { duration: 200, delay: 60, easing: 'ease-in', fill: 'forwards' });
    back.finished.then(onClosed, () => {});
    return () => { back.cancel(); pull.cancel(); };
    // The card's rect is fixed while it is open; only closing replays it.
  }, [closing]);

  return (
    <>
      <div ref={neck} className="absolute bg-(--dock)" style={{ ...place(bar), transformOrigin: left ? 'left' : 'right' }} />
      <div ref={bg} data-slot="rail-chat-bg" className="absolute bg-(--dock)" style={place(card)} />
    </>
  );
}

// A seat on the strip; how it grows and shrinks is .dock-seat in desktop.css.
const SEAT = 'dock-seat relative grid size-11 shrink-0 cursor-pointer place-items-center rounded-full';

/* The grip at the top of the strip: drag it to move the rail up or down its
   edge, where it stays. Double-click puts it back in the middle; with the
   keyboard, the arrows nudge it and Home and End send it to either end. The
   pointer is captured for the drag, so the pointer leaving the strip's shape
   does not drop it. */
function Grip({ stripH, y, onStart, onMove, onEnd }) {
  const drag = useRef(null);
  const room = () => Math.max(1, window.innerHeight - stripH);
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const down = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { from: e.clientY, y, last: y };
    onStart();
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    d.last = clamp(d.y + (e.clientY - d.from) / room());
    onMove(d.last);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d) onEnd(d.last);
  };
  const key = (e) => {
    const to = { ArrowUp: y - 0.05, ArrowDown: y + 0.05, Home: 0, End: 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onEnd(clamp(to));
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      data-slot="rail-grip"
      aria-label="Move the rail"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(y * 100)}
      title="Drag to move the rail. Double-click to centre it."
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={() => onEnd(0.5)}
      onKeyDown={key}
      className="group/grip flex h-5 w-full shrink-0 cursor-grab touch-none items-center justify-center outline-none active:cursor-grabbing">
      <span className="h-1 w-5 rounded-full bg-white/25 transition-all duration-150 group-hover/grip:w-7 group-hover/grip:bg-white/55 group-focus-visible/grip:w-7 group-focus-visible/grip:bg-white/55 group-active/grip:w-8 group-active/grip:bg-white/80" />
    </div>
  );
}

function Strip({ boxRef, offset = 0, grip, children }) {
  const seats = useRef(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = seats.current;
    const fit = () => setOver(el.scrollHeight > el.clientHeight + 1);
    const sizes = new ResizeObserver(fit);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  return (
    <div ref={boxRef} data-shape className="relative flex max-h-full shrink-0 flex-col" style={{ width: STRIP_W, paddingBlock: FLARE, top: offset }}>
      {grip}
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
const besideRail = (left) => (left ? { left: STRIP_W + 10 } : { right: STRIP_W + 10 });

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
      {t.line && <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-fg-2">{t.line}</p>}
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
  useEffect(() => () => { act('closeChat', {}); }, []);
  // Another of its chats: drop what the last one showed while it is read.
  const pick = useCallback((id) => { setConv(null); setSession(id); }, []);
  return [conv, setConv, setSession, pick];
}

function FloatingChat({ teammate: t, card, left, closing, onClose }) {
  const [conv, setConv, setSession, pick] = useConversation(t);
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
  // An Esc a menu already took (it marks the event handled) leaves it open.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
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
  const switchTo = (id) => {
    if (id === conv?.session) return;
    setSent([]);
    setError('');
    pick(id);
  };

  /* The box main cuts the window to is the card's final rect from the first
     frame, with the gap to the strip (where the neck runs) and PAD around it
     for the background's overshoot; the background itself is in the liquid
     layer, and this draws only what sits on it. */
  const box = left
    ? { left: STRIP_W, width: GAP + card.w + PAD }
    : { left: card.x - PAD, width: card.w + PAD + GAP };
  return (
    <section
      data-shape
      data-slot="rail-chat"
      data-teammate={t.id}
      data-closing={closing || undefined}
      aria-label={`Chat with ${t.name}`}
      className="absolute"
      style={{ ...box, top: card.y - PAD, height: card.h + 2 * PAD, ...tintStyle(t) }}>
      <div
        className="dock-content absolute flex flex-col overflow-hidden"
        style={{ left: left ? GAP : PAD, top: PAD, width: card.w, height: card.h, borderRadius: CARD_R }}>
        <header className="flex items-center gap-2.5 pt-3 pr-3 pb-2 pl-4">
          <TeammateAvatar teammate={t} size={34} state={AVATAR_STATE[t.state] || 'idle'} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] leading-5 font-semibold text-fg">{t.name}</div>
            <Threads chats={conv?.chats || []} current={conv?.session} onPick={switchTo} />
          </div>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" title="More" aria-label="More" data-slot="rail-chat-more" className={ICON_BUTTON}>
                <EllipsisIcon className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent data-shape data-keep-focus align="end" className={MENU}>
              <DropdownMenuItem data-slot="rail-chat-open" className={MENU_ITEM} onSelect={() => act('open', conv?.chat ? { chat: conv.chat } : {})}>
                <MaximizeIcon />Open in Conn
              </DropdownMenuItem>
              <DropdownMenuItem data-slot="rail-chat-hide" className={MENU_ITEM} onSelect={() => act('hideTeammate', { teammate: t.id })}>
                <EyeOffIcon />Hide from rail
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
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
          className="mx-3 mt-2 mb-3 flex min-h-10 items-end gap-2 rounded-[24px] border border-white/[.045] bg-(--dock-field) transition-colors focus-within:border-[#6a6a6a]"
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

/* Which of the teammate's chats the card shows, and a menu of the others.
   The newest is its main chat; an older one goes by its title. */
function Threads({ chats, current, onPick }) {
  const name = (c, i) => (i === 0 ? 'Main chat' : c.title || 'Chat');
  const at = chats.findIndex((c) => c.id === current);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-slot="rail-chat-threads"
          className="-ml-1.5 flex max-w-full cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-[13px] leading-5 text-fg-3 transition-colors hover:bg-(--dock-hover) hover:text-fg data-[state=open]:bg-(--dock-hover) data-[state=open]:text-fg">
          <span className="truncate">{at > 0 ? name(chats[at], at) : 'Main chat'}</span>
          <ChevronDownIcon className="size-3.5 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent data-shape data-keep-focus align="start" className={cn(MENU, 'max-h-64 w-60')}>
        {!chats.length && <DropdownMenuItem disabled className={MENU_ITEM}>No chats yet</DropdownMenuItem>}
        {chats.map((c, i) => (
          <DropdownMenuItem key={c.id} data-slot="rail-chat-thread" className={MENU_ITEM} onSelect={() => onPick(c.id)}>
            <span className="min-w-0 flex-1 truncate">{name(c, i)}</span>
            {c.id === current && <CheckIcon className="text-fg-2" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The dock's menus: dark like the card, no glass.
const MENU = 'min-w-44 rounded-[14px] border-white/[.06] bg-(--dock-raised) p-1 text-fg shadow-[0_8px_24px_rgb(0_0_0/.4)] [backdrop-filter:none]';
const MENU_ITEM = 'gap-2 rounded-[10px] px-2.5 py-1.5 text-[13px] focus:bg-(--dock-hover) [&_svg]:size-4';

// Both sides of the chat are bubbles; the person's in the teammate's colour.
const BUBBLE = 'max-w-[85%] rounded-[22px] px-3 py-2 text-[14px] leading-normal [overflow-wrap:anywhere]';
const NO_FULL_VIEW = { table: { fullscreen: false } };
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
          app's link and shell handlers, which need Conn's window. A table's
          full view needs it too: this window is cut to the shape of the chat. */}
      <Streamdown className="size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0" linkSafety={{ enabled: false }} controls={NO_FULL_VIEW}>{row.item.text}</Streamdown>
    </div>
  );
}
