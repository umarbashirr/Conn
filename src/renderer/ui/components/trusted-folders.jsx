// Settings, Permissions: the folders the person trusts, and taking one back.
import { useCallback, useEffect, useState } from 'react';
import { FolderIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { toast } from '../shell/toast';

export function TrustedFolders() {
  const [folders, setFolders] = useState(null);
  const load = useCallback(() => window.conn.trust.list().then(setFolders).catch(() => setFolders([])), []);
  useEffect(() => { load(); return window.conn.trust.onChanged(load); }, [load]);
  const remove = async (dir) => {
    const res = await window.conn.trust.revoke(dir).catch((e) => ({ error: e.message }));
    if (res?.error) toast('Could not remove that folder', res.error);
    load();
  };
  return (
    <section data-slot="trusted-folders" className="mb-7">
      <h3 className="px-0.5 font-medium text-[12px] text-fg-3">Trusted folders</h3>
      <p className="mt-0.5 px-0.5 text-[13px] text-fg-2 leading-prose">
        A project's own hooks, servers, plugins and settings run only in these folders and the ones inside them. Remove one and
        its chats go back to restricted from their next message.
      </p>
      <div className="mt-3 rounded-[10px] border border-line bg-sheet px-4 dark:border-line-2">
        {folders?.length ? (
          <ul className="max-h-72 divide-y divide-line overflow-y-auto">
            {folders.map(({ dir, missing }) => (
              <li key={dir} className="flex min-h-10 items-center gap-2 py-1.5">
                <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-3" />
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]" title={dir}>{dir}</span>
                {missing && <span className="shrink-0 text-[12px] text-fg-3">not there any more</span>}
                <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Stop trusting ${dir}`} title="Stop trusting" onClick={() => remove(dir)}>
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-2.5 text-[13px] text-fg-2">{folders ? 'None yet. Conn asks when a folder brings something of its own.' : 'Reading…'}</p>
        )}
      </div>
    </section>
  );
}
