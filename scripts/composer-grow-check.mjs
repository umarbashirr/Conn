/* The message box under fast input, at each chat text size: dictation tools
   type a letter every few milliseconds, which once grew the box past the
   window. In the app, hidden, over src/renderer/ui/components/composer.jsx and
   src/renderer/ui/lib/zoom.js.
     npx vite build && node scripts/composer-grow-check.mjs */
import { boot, evaluate, stop } from '../.claude/skills/verify/drive.mjs';

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`); if (!ok) failed++; };

const type = (scale) => `(async () => {
  document.documentElement.style.setProperty('--chat-scale', '${scale}');
  const input = document.querySelector('#composer .conn-input');
  const box = document.querySelector('#composer [data-slot=input-group]');
  const settle = () => new Promise((r) => setTimeout(r, 600));
  input.focus();
  document.execCommand('selectAll'); document.execCommand('delete');
  await settle();
  let tallest = 0;
  for (const c of 'He will use his own account and wants a complete prompt with everything in it. '.repeat(3)) {
    document.execCommand('insertText', false, c);
    await new Promise((r) => setTimeout(r, 8));
    tallest = Math.max(tallest, box.getBoundingClientRect().height);
  }
  await settle();
  const end = box.getBoundingClientRect().height;
  return { zoom: box.currentCSSZoom, tallest, end, style: box.style.height + box.style.overflow, top: document.querySelector('#agent-root').getBoundingClientRect().top };
})()`;

const s = await boot({ noAgents: true });
try {
  for (const scale of [1, 1.15, 1.4]) {
    const r = await evaluate(s, type(scale), { awaitPromise: true });
    check(`fast-input-at-${scale}-grows-no-further-than-the-text`, Math.abs(r.zoom - scale) < 0.01 && r.end > 60 && r.tallest <= r.end + 2, JSON.stringify(r));
    check(`the-box-at-${scale}-is-handed-back-to-its-text`, r.style === '', JSON.stringify(r));
  }
} finally { await stop(s); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
