/* React owns the window. app.js still reaches for a few nodes directly, the
   terminal host among them, so the shell has to be on screen before boot()
   runs. render() on its own schedules that work rather than doing it, so flush
   it first. */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { TooltipProvider } from '@/components/ui/tooltip';
import { boot } from '../app.js';
import Shell, { ChatShell, SettingsShell } from './shell/Shell';
import './index.css';

const page = new URLSearchParams(location.search);
const Page = page.has('chat') ? ChatShell : page.has('settings') ? SettingsShell : Shell;
const root = createRoot(document.getElementById('root'));

flushSync(() => {
  root.render(
    <TooltipProvider delayDuration={400}>
      <Page />
    </TooltipProvider>,
  );
});

boot();

/* The boot splash (index.html) gives way as soon as the shell has drawn its
   first frame, and takes no clicks from then on. */
const splash = document.getElementById('boot');
if (splash) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    performance.mark('conn:app-painted');
    splash.classList.add('bs-out');
    setTimeout(() => splash.remove(), 300);
  }));
}
