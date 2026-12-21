/* A desktop overlay's page (build/renderer/desktop.html?overlay=<kind>).
   The kind picks what is drawn from OVERLAYS; main opens one window per kind
   and display (src/main/overlays.js KINDS). */
import '@fontsource-variable/inter';
import '../../styles.css';
import '../index.css';
import './desktop.css';
import { createRoot } from 'react-dom/client';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConnBar } from './conn-bar.jsx';
import { Probe } from './probe.jsx';
import { TeammateRail } from './rail.jsx';
import { useShapes } from './use-desktop.js';

const OVERLAYS = {
  probe: Probe,
  bar: ConnBar,
  rail: TeammateRail,
};

function Overlay() {
  useShapes();
  const Kind = OVERLAYS[window.connDesktop?.kind];
  return Kind ? <Kind /> : null;
}

createRoot(document.getElementById('root')).render(
  <TooltipProvider delayDuration={400}>
    <Overlay />
  </TooltipProvider>,
);
