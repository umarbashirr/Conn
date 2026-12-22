/* A page given a size of its own is drawn scaled to the pane. What an agent
   sees and does there must be in the page's own pixels all the same: a
   screenshot is the size it asked for, a picture of an element is that element,
   and a click, a hover and a drag land where the page says things are. In the
   pane at a size shrunk to fit and one that is not, with the pane shut, and
   with no size at all. Run for a change to 'src/main/browser.js' or
   'src/main/tools.js' (check.mjs). Starts a hidden Conn. */
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { boot, invoke, stop } from '../.claude/skills/verify/drive.mjs';

const sharp = createRequire(import.meta.url)('sharp');
const PAGE = `<!doctype html><body style="margin:0;height:560px;overflow:hidden">
<style>div{position:absolute;width:60px;height:40px}</style>
<div id="from" style="left:40px;top:80px;background:#c00000"></div>
<div id="to" style="left:280px;top:460px;background:#0000c0"></div>
<script>window.heard = []; for (const k of ['mousedown', 'mouseup', 'mouseover', 'click']) addEventListener(k, (e) => heard.push(k + ' ' + e.target.id), true)</script></body>`;

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`); if (!ok) failed++; };

const server = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end(PAGE); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const s = await boot();
try {
  const heard = () => invoke(s, 'evaluate', { code: 'heard.splice(0).join()' }).then(String);
  await invoke(s, 'navigate', { url: `http://127.0.0.1:${server.address().port}/` });
  for (const [name, size, open] of [
    ['no-size', null, true], ['desktop', [1280, 929], true], ['small-phone', [390, 600], true], ['phone', [390, 844], true],
    ['phone-pane-shut', [390, 844], false], ['desktop-pane-shut', [1280, 929], false],
  ]) {
    await invoke(s, 'preview', { open });
    if (size) await invoke(s, 'setViewport', { width: size[0], height: size[1] });
    if (size) {
      const shot = await invoke(s, 'screenshot');
      check(`${name}-screenshot-is-its-size`, shot.width === size[0] && shot.height === size[1], `${shot.width}x${shot.height}`);
      fs.rmSync(shot.path, { force: true });
    }
    const part = await invoke(s, 'screenshot', { target: '#to' });
    const { dominant } = await sharp(part.path).stats();
    check(`${name}-element-screenshot-is-the-element`, part.width === 60 && part.height === 40 && dominant.b > 150 && dominant.r < 40, `${part.width}x${part.height} ${JSON.stringify(dominant)}`);
    fs.rmSync(part.path, { force: true });
    await heard();
    await invoke(s, 'click', { target: '#to' });
    const clicked = await heard();
    check(`${name}-click-lands`, clicked.endsWith('mousedown to,mouseup to,click to'), clicked);
    await invoke(s, 'hover', { target: '#from' });
    const hovered = await heard();
    check(`${name}-hover-lands`, hovered.includes('mouseover from'), hovered);
    await invoke(s, 'drag', { from: '#from', to: '#to' });
    const dragged = await heard();
    check(`${name}-drag-lands`, dragged.includes('mousedown from') && dragged.includes('mouseup to'), dragged);
  }
} finally {
  await stop(s);
  server.close();
}
console.log(failed ? `${failed} failed` : 'browser-size-check: all passed');
process.exit(failed ? 1 : 0);
