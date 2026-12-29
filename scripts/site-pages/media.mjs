/* Cuts the pictures the site shows from the ones the editor's own script takes
   (conn/pictures.mjs in the conn-ide repo), into site/media.
     node scripts/site-pages/media.mjs <folder of those pictures> */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import sharp from 'sharp';

const from = path.resolve(process.argv[2]);
const to = path.resolve(import.meta.dirname, '../../site/media');
const src = (name) => sharp(path.join(from, `${name}.png`));
const save = async (image, name, quality = 82) => { const { width, height, size } = await image.webp({ quality, effort: 6 }).toFile(path.join(to, `${name}.webp`)); console.log(`${name}.webp ${width}x${height} ${Math.round(size / 1024)} KB`); };
const cut = (name, left, top, width, height) => src(name).extract({ left, top, width, height });

await save(src('review').resize(1920), 'editor');
await save(src('review').resize(1080), 'editor-small', 76);
await save(src('agents').resize(2200), 'agents');
await save(src('agents').resize(1080), 'agents-small', 76);
await save(cut('chip', 2050, 146, 820, 484), 'chip');
await save(cut('inline', 106, 258, 962, 424), 'inline');
await save(cut('review', 106, 350, 962, 392), 'review');
await save(cut('review', 2050, 424, 820, 530), 'reply');
await save(cut('asks', 2070, 280, 780, 540), 'ask');

// One window, three themes: the same moment, side by side.
const [w, h] = [2880, 1800];
const edges = [0, 1072, 2044, w];
const slices = await Promise.all(['review-abyss', 'review', 'review-conn-light'].map(async (name, i) => ({ input: await cut(name, edges[i], 0, edges[i + 1] - edges[i], h).toBuffer(), left: edges[i], top: 0 })));
const three = await sharp({ create: { width: w, height: h, channels: 3, background: '#000' } }).composite(slices).png().toBuffer();
await save(sharp(three).resize(2200), 'themes');
await save(sharp(three).resize(1080), 'themes-small', 76);

execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', '0.4', '-i', path.join(from, 'film.mkv'), '-vf', 'setpts=0.8*PTS,scale=1920:1200:flags=lanczos,fps=30', '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-threads', '4', path.join(to, 'demo.mp4')]);
execFileSync('google-chrome', ['--headless=new', '--no-first-run', '--hide-scrollbars', '--allow-file-access-from-files', '--window-size=1200,630', '--virtual-time-budget=3000', `--screenshot=${path.resolve(to, '../og.png')}`, `file://${path.join(import.meta.dirname, 'og.html')}`], { stdio: 'ignore' });
