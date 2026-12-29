/* Settings as a page of its own, for the editor (conn-ide), which shows it in a
   tab and loads it with ?settings=<section>. What the agent window has in three
   modals is on one nav here, the agents and their models first. */
import { useEffect } from 'react';
import { BotIcon, ChartNoAxesColumnIcon, LayoutGridIcon, PlugIcon, ZapIcon } from 'lucide-react';

import { CatalogPanel } from '@/components/catalog-panel';
import { SettingsPage, settingsModal } from '@/components/settings-page';
import { PROVIDERS } from '@/components/settings-panel';
import { UsageBody } from '@/components/usage-page';
import { useSteady } from '@/lib/steady';
import { setSkillsTab } from '../shell/skills-store.js';
import { useAgent } from '../useAgent';
import { useCatalog } from '../useCatalog';
import { useSettings, useUpdates } from '../useSettings';

const TOOLS = [
  ['apps', 'Apps', LayoutGridIcon],
  ['skills', 'Skills', ZapIcon],
  ['mcp', 'MCP servers', PlugIcon],
  ['agents', 'CLI helpers', BotIcon],
  ['usage', 'Usage', ChartNoAxesColumnIcon],
];
const isTool = (id) => TOOLS.some(([tool]) => tool === id);

export function SettingsTab() {
  const agent = useSteady(useAgent());
  const catalog = useSteady(useCatalog());
  const updates = useSteady(useUpdates());
  const { settings, set, reset } = useSettings();
  const models = `agent-${PROVIDERS[agent.provider] ? agent.provider : 'claude'}`;
  const section = settingsModal.use() || models;

  useEffect(() => {
    // The library beside it is for teammates.
    setSkillsTab('cli');
    settingsModal.open(new URLSearchParams(location.search).get('settings') || null);
    window.connChat = {
      settings: (at) => settingsModal.open(typeof at === 'string' && at ? at : null),
      customize: (at) => settingsModal.open(isTool(at) ? at : 'apps'),
      usage: () => settingsModal.open('usage'),
    };
    return () => { window.connChat = null; };
  }, []);

  const tool = section === 'usage' ? <UsageBody providers={agent.providers} />
    : isTool(section) ? (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col px-7 pt-5 pb-6">
        <CatalogPanel catalog={catalog} section={section} provider={agent.provider} />
      </div>
    ) : null;

  return (
    <SettingsPage section={section} settings={settings} set={set} reset={reset} agent={agent} updates={updates} tools={TOOLS} tool={tool} />
  );
}
