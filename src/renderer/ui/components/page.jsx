/* What the pages are built from: Home in the sheet, and
   Settings, the Marketplace, Usage, Pipelines and Schedule in their modals.
   A strip along the top that drags the window and leaves the window buttons
   their corner, a title with one line under it and the page's own buttons at
   the right, and groups of rows in bordered cards. */
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/* One column for every page, centred in the sheet. Left-aligned, a
   sheet wider than the column (the conversation list put away, a large
   window) left an empty band down the right. Settings is narrower, rows of
   text and a control, and starts at its own gutter. */
export const PAGE_COLUMN = 'mx-auto w-full max-w-[1440px] px-8';
export const SETTINGS_COLUMN = 'w-full max-w-[760px] px-8';

// The window buttons float over the sheet's top right, so a page starts below
// them.
export const PageTop = () => <div data-drag data-head-right className="h-[44px] flex-none" />;

export function PageHead({ title, description, children, className }) {
  return (
    <div className={cn('flex items-end gap-4 pb-6', className)}>
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-semibold text-[22px] tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-fg-3">{description}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}

// A small label over a card of rows, hairlines between them.
export function Group({ label, note, action, children, className, cardClassName }) {
  return (
    <section className={cn('mb-7', className)}>
      {(label || action) && (
        <div className="mb-2 flex items-center gap-2 px-0.5">
          <h3 className="min-w-0 flex-1 truncate font-medium text-[12px] text-fg-3">{label}</h3>
          {action}
        </div>
      )}
      {note && <p className="-mt-1 mb-2 px-0.5 text-[12px] text-fg-3 leading-prose">{note}</p>}
      {children && (
        <div className={cn('divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-sheet', cardClassName)}>
          {children}
        </div>
      )}
    </section>
  );
}

// The left column of Settings and Customize, on the list's colour.
export function PageNav({ title, children, className }) {
  return (
    <nav className={cn('flex w-[232px] shrink-0 flex-col overflow-y-auto border-line border-r bg-list px-2.5 pb-3', className)}>
      <div className="h-4 flex-none" />
      <h2 className="px-2.5 pt-1 pb-2 font-semibold text-[15px]">{title}</h2>
      {children}
    </nav>
  );
}

export const NavLabel = ({ children }) => (
  <div data-slot="nav-label" className="px-2.5 pt-3.5 pb-1.5 font-medium text-[12px] text-fg-3">{children}</div>
);

export function NavItem({ on, icon: Icon, label, note, onClick }) {
  return (
    <button
      type="button"
      title={label}
      aria-current={on ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-[32px] w-full flex-none items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] text-fg-2 transition-colors hover:bg-hover hover:text-foreground',
        '[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
        on && 'bg-hover font-medium text-foreground [&_svg]:text-foreground',
      )}>
      <Icon />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {note}
    </button>
  );
}

// A pill toggle of a few choices, the page headers' period and tab pickers.
export function Seg({ value, onChange, options, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex gap-0.5 rounded-full border border-line bg-raised p-0.5">
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={cn(
            'inline-flex h-[26px] items-center gap-1.5 rounded-full px-3 font-medium text-[13px] text-fg-3 transition-colors hover:text-foreground [&_svg]:size-3.5',
            value === id && 'bg-sheet text-foreground shadow-[0_1px_2px_rgba(0,0,0,.2),inset_0_0_0_1px_hsl(var(--line))]',
          )}>
          {text}
        </button>
      ))}
    </div>
  );
}

/* What a page in the chat's place shares: toasts land below its header
   rather than on its buttons, unless it places them itself (null), and Escape
   is the page's unless focus is in a field, a dialog or a menu, which have
   their own. */
export function usePageEscape(onEscape, toastTop = '84px') {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!toastTop) return undefined;
    const root = document.documentElement.style;
    root.setProperty('--toast-top', toastTop);
    return () => root.removeProperty('--toast-top');
  }, [toastTop]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, [contenteditable="true"], [role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
