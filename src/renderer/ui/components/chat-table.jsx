import { useContext, useEffect, useRef, useState } from 'react';
import { CheckIcon, ChevronDownIcon, CopyIcon, DownloadIcon, Maximize2Icon, XIcon } from 'lucide-react';
import { extractTableDataFromElement, StreamdownContext, tableDataToCSV, tableDataToMarkdown, tableDataToTSV } from 'streamdown';

import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { wantsExternal } from '@/lib/links';
import { toast } from '../shell/toast';

const COPY = [
  { label: 'Markdown', from: tableDataToMarkdown },
  { label: 'CSV', from: tableDataToCSV },
  { label: 'TSV', from: tableDataToTSV },
];
// Excel reads a CSV as UTF-8 only when it opens with the byte order mark.
const DOWNLOAD = [
  { label: 'CSV', file: 'table.csv', type: 'text/csv', from: (data) => `\uFEFF${tableDataToCSV(data)}` },
  { label: 'Markdown', file: 'table.md', type: 'text/markdown', from: tableDataToMarkdown },
];

function download({ file, type, from }, table) {
  const url = URL.createObjectURL(new Blob([from(extractTableDataFromElement(table))], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file;
  a.click();
  URL.revokeObjectURL(url);
}

// Words beside the icon in the full view, the icon alone over a table in the chat.
function FormatMenu({ name, word, Icon, formats, onPick, disabled, full }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size={full ? 'sm' : 'icon-xs'} aria-label={name} title={name} disabled={disabled} className="text-muted-foreground">
          <Icon />
          {full && <span className="max-sm:sr-only">{word}</span>}
          {full && <ChevronDownIcon className="size-3" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {formats.map((f) => <DropdownMenuItem key={f.label} onSelect={() => onPick(f)}>{f.label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TableTools({ table, disabled, full }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async ({ from }) => {
    try {
      const text = from(extractTableDataFromElement(table.current));
      // The HTML too, so it pastes into a document or a sheet as a table.
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([table.current.outerHTML], { type: 'text/html' }),
      })]);
      setCopied(true);
    } catch (e) {
      toast('Could not copy the table', e.message);
    }
  };

  return (
    <>
      <FormatMenu name={copied ? 'Copied' : 'Copy table'} word={copied ? 'Copied' : 'Copy'} Icon={copied ? CheckIcon : CopyIcon} formats={COPY} onPick={copy} disabled={disabled} full={full} />
      <FormatMenu name="Download table" word="Download" Icon={DownloadIcon} formats={DOWNLOAD} onPick={(f) => download(f, table.current)} disabled={disabled} full={full} />
    </>
  );
}

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/* A table in a reply, and its full view. Streamdown draws both itself, but its
   full view is a bare sheet over the whole window whose header row lies over
   its buttons, and its menus are cut off at the edge of a short table. */
export function ChatTable({ children, className: _className, node: _node, dir, ...rest }) {
  const { isAnimating } = useContext(StreamdownContext);
  const table = useRef(null);
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState({ rows: 0, columns: 0 });

  const show = (next) => {
    if (next) {
      const { headers, rows } = extractTableDataFromElement(table.current);
      setSize({ rows: rows.length, columns: headers.length });
    }
    setOpen(next);
  };

  return (
    <div data-streamdown="table-wrapper" dir={dir} className="my-4 flex flex-col border">
      <div className="flex items-center">
        <TableTools table={table} disabled={isAnimating} />
        <Dialog open={open} onOpenChange={show}>
          <DialogTrigger asChild>
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Open full view" title="Open full view" disabled={isAnimating} className="text-muted-foreground">
              <Maximize2Icon />
            </Button>
          </DialogTrigger>
          <DialogContent
            showCloseButton={false}
            className="conn-table-view flex max-h-[88vh] w-max min-w-[min(420px,calc(100%-2rem))] flex-col gap-0 overflow-hidden bg-sheet p-0 sm:max-w-[calc(100%-4rem)]">
            <div className="flex shrink-0 items-center gap-1 border-b border-line py-2.5 pr-3 pl-5">
              <div className="mr-auto flex min-w-0 items-baseline gap-2.5 pr-4">
                <DialogTitle className="text-[15px]">Table</DialogTitle>
                <DialogDescription className="truncate text-[13px]">{count(size.rows, 'row')}, {count(size.columns, 'column')}</DialogDescription>
              </div>
              <TableTools table={table} full />
              <DialogClose asChild>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" title="Close" className="text-muted-foreground"><XIcon /></Button>
              </DialogClose>
            </div>
            {/* A link opens in the Browser pane, which this would be covering. */}
            <div
              role="region"
              aria-label="Table"
              tabIndex={0}
              dir={dir}
              className="min-h-0 overflow-auto outline-none"
              onClick={(e) => { if (e.target.closest('a') && !wantsExternal(e)) setOpen(false); }}>
              <table style={{ '--columns': size.columns }}>{children}</table>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      <div className="overflow-x-auto">
        <table ref={table} data-streamdown="table" className="w-full divide-y divide-border" {...rest}>{children}</table>
      </div>
    </div>
  );
}
