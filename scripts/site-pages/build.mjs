/* Writes the site's pages: the same head, header and footer round each file in
   pages/, the docs from docs/guide.md and the changelog from the release notes.
     node scripts/site-pages/build.mjs            write them into site/
     node scripts/site-pages/build.mjs --check    say whether site/ has them as they would be written
   /play, the 3D world, is a page of its own and is not written here. */
import fs from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, '../..');
const SITE = path.join(ROOT, 'site');
const ORIGIN = 'https://useconn.dev';
const REPO = 'https://github.com/umarbashirr/Conn';
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NAV = [['/docs/', 'Docs'], ['/changelog', 'Changelog'], ['/security', 'Security'], ['/pricing', 'Pricing']];
const FOOT = [
  ['Conn', [['/download', 'Download'], ['/changelog', 'Changelog'], ['/pricing', 'Pricing'], ['/compare', 'Conn and Cursor']]],
  ['Learn', [['/docs/', 'Docs'], ['/docs/editor', 'The editor'], ['/docs/teammates', 'Teammates'], ['/security', 'Security']]],
  ['Project', [[REPO, 'GitHub'], [`${REPO}/issues`, 'Issues'], ['/contact', 'Contact'], ['/play', 'Play']]],
  ['Legal', [['/privacy', 'Privacy'], ['/terms', 'Terms'], ['https://opensource.org/license/mit', 'MIT license']]],
];

/* Every icon is drawn once a page, and only the ones it shows. The logos and most
   icons are the game's; `logo-linux` is asked for as `linux`. */
const SYMBOLS = new Map([...read(SITE, 'play.html').matchAll(/<symbol id="([^"]+)".*?<\/symbol>/gs)].map((m) => [m[1], m[0]]));
const line = (id, inner) => SYMBOLS.set(id, `<symbol id="${id}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${inner}</symbol>`);
line('i-none', '<circle cx="12" cy="12" r="9" stroke-dasharray="4.4 5.02" />');
line('i-mail', '<rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 7 8.5 6 8.5-6" />');
const icon = (id, size = 18) => `<svg class="ico" width="${size}" height="${size}" aria-hidden="true" focusable="false"><use href="#${SYMBOLS.has(id) ? id : `logo-${id}`}" /></svg>`;
const sprite = (html) => {
  const ids = new Set([...html.matchAll(/<use href="#([^"]+)"/g)].map((m) => m[1]));
  if (html.includes('data-get')) for (const id of ['logo-linux', 'logo-windows', 'logo-apple']) ids.add(id); // site.js picks one
  if (html.includes('data-copy')) ids.add('i-check');
  return `<svg class="sprite" width="0" height="0" aria-hidden="true" focusable="false">${[...ids].map((id) => { if (!SYMBOLS.has(id)) throw new Error(`no icon ${id}`); return SYMBOLS.get(id); }).join('')}</svg>`;
};

const list = (links, here) => links.map(([href, name]) => `<li><a href="${href}"${href === here ? ' aria-current="page"' : ''}>${name}</a></li>`).join('');
const layout = ({ url, title, description, body, kind = 'page' }) => {
  const whole = url === '/' ? title : `${title} · Conn`;
  const here = url.startsWith('/docs/') ? '/docs/' : url;
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(whole)}</title>
    <meta name="description" content="${esc(description)}" />
    <link rel="canonical" href="${ORIGIN}${url}" />
    <meta name="color-scheme" content="dark" />
    <meta name="theme-color" content="#141311" />
    <link rel="icon" href="/favicon.png?v=3" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Conn" />
    <meta property="og:url" content="${ORIGIN}${url}" />
    <meta property="og:title" content="${esc(whole)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:image" content="${ORIGIN}/og.png?v=6" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="Conn: the code editor for the AI plan you already have." />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="preload" href="/fonts/schibsted-grotesk.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="/site.css" />
    <script src="/site.js" defer></script>${url === '/' ? `
    <script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Conn', url: `${ORIGIN}/`, description, image: `${ORIGIN}/og.png`, applicationCategory: 'DeveloperApplication', operatingSystem: 'Linux, Windows, macOS', downloadUrl: `${ORIGIN}/download`, license: 'https://opensource.org/license/mit', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } })}</script>` : ''}
  </head>
  <body class="${kind}">
    {{sprite}}
    <a class="skip" href="#main">Skip to content</a>
    <header class="top">
      <div class="wrap top-in">
        <a class="brand" href="/"><img src="/mark.webp" width="30" height="30" alt="" />Conn</a>
        <nav class="top-links" aria-label="Main"><ul>${list(NAV, here)}</ul></nav>
        <a class="top-repo" href="${REPO}">${icon('github', 18)}GitHub</a>
        <a class="btn small" href="/download">${icon('i-download', 17)}Download</a>
        <details class="top-menu">
          <summary><span class="sr">Menu</span><i aria-hidden="true"></i></summary>
          <nav aria-label="Main, small screens"><ul>${list([...NAV, [REPO, 'GitHub']], here)}</ul></nav>
        </details>
      </div>
    </header>
    <main id="main">
${body}
    </main>
    <footer class="foot">
      <div class="wrap">
        <div class="foot-cols">
          <a class="brand" href="/"><img src="/mark.webp" width="30" height="30" alt="" loading="lazy" />Conn</a>
${FOOT.map(([name, links]) => `          <nav aria-label="${name}"><h2>${name}</h2><ul>${list(links)}</ul></nav>`).join('\n')}
        </div>
        <p class="foot-small">Conn is made by one developer and is not affiliated with Anthropic, OpenAI, SpaceXSI, GitHub or Microsoft. Their names and logos belong to them.</p>
      </div>
    </footer>
  </body>
</html>
`;
  return html.replace('{{sprite}}', () => sprite(html));
};

/* A page's file starts with a comment of its title and description, one to a line. */
const front = (text) => {
  const [head, meta] = /^<!--\n([\s\S]*?)\n-->\n/.exec(text);
  return { ...Object.fromEntries(meta.split('\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i), l.slice(i + 1).trim()]; })), body: text.slice(head.length) };
};
const filled = (body) => body.replace(/\{\{icon ([\w-]+)(?: (\d+))?\}\}/g, (_, id, size) => icon(id, size)).replaceAll('{{repo}}', REPO);

const slugOf = (s) => s.toLowerCase().replace(/`|&[a-z]+;/g, '').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');

// ---- docs ----
const guide = read(ROOT, 'docs/guide.md');
const [, ...parts] = guide.split(/^## /m);
const NAMES = { 'the-editor': 'editor', 'the-agent-panel': 'agent', 'opening-a-project': 'projects', 'your-phone': 'phone', 'skills-and-mcp-servers': 'skills', 'the-terminal': 'terminal', 'recording-the-page': 'recording', 'using-it-from-another-agent': 'other-agents', 'how-it-fits-together': 'inside', 'limits-worth-knowing': 'limits' };
const chapters = parts.map((part) => {
  const [title] = part.split('\n', 1);
  const slug = slugOf(title);
  return { title, slug, to: NAMES[slug] ?? slug, text: part.slice(title.length) };
});
// `#install` in the guide is a page here, and a file beside it is on GitHub.
const linked = (href) => {
  const anchor = /^#(.+)$/.exec(href)?.[1];
  const chapter = anchor && chapters.find((c) => c.slug === anchor);
  if (chapter) return `/docs/${chapter.to}`;
  return /^(https?:|#|mailto:|\/)/.test(href) ? href : `${REPO}/blob/main/${path.posix.normalize(path.posix.join('docs', href))}`;
};
const pictures = new Set(); // the guide's own, copied beside its pages
const renderer = {
  heading({ tokens, depth, text }) { return `<h${depth} id="${slugOf(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`; },
  link({ href, tokens }) { return `<a href="${esc(linked(href))}">${this.parser.parseInline(tokens)}</a>`; },
  image({ href, text }) { pictures.add(path.basename(href)); return `<img class="shot" src="/docs/media/${path.basename(href)}" loading="lazy" alt="${esc(text)}" />`; },
  table(token) { return `<div class="scroll" tabindex="0">${marked.Renderer.prototype.table.call(this, token)}</div>`; },
  code({ text, lang }) { return `<pre tabindex="0"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(text)}</code></pre>\n`; },
};
marked.use({ renderer });
const side = (here) => `<ul>${[['/docs/', 'Start here'], ...chapters.map((c) => [`/docs/${c.to}`, c.title])].map(([href, name]) => `<li><a href="${href}"${href === here ? ' aria-current="page"' : ''}>${name.replace(/`/g, '')}</a></li>`).join('')}</ul>`;
const docs = (url, title, inner, next) => `      <div class="wrap docs-in">
        <nav class="docs-side" aria-label="Docs">${side(url)}</nav>
        <details class="docs-menu"><summary>${title}</summary>${side(url)}</details>
        <article class="prose">
          <h1>${title}</h1>
${inner}
          ${next ? `<p class="docs-next"><a href="/docs/${next.to}">Next: ${next.title}</a></p>` : ''}
        </article>
      </div>`;

// ---- changelog ----
const notes = fs.readdirSync(path.join(ROOT, '.github/release-notes')).filter((f) => f.startsWith('v'))
  .map((f) => ({ version: f.slice(1, -3), text: read(ROOT, '.github/release-notes', f) }))
  .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
const DATES = JSON.parse(read(HERE, 'release-dates.json'));
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const changes = notes.map(({ version, text }) => {
  const body = text.split(/^## In this version$/m)[1]?.split(/^SHA256SUMS is/m)[0];
  if (!body) throw new Error(`v${version}: no "## In this version" in its notes`);
  if (!DATES[version]) throw new Error(`v${version}: no date in release-dates.json`);
  // A line that is only bold is a heading there.
  const md = body.trim().replace(/^\*\*([^*\n]+)\*\*$/gm, '### $1');
  return `        <section class="release" aria-labelledby="v${version}">
          <div class="release-head"><h2 id="v${version}">${version}</h2><time datetime="${DATES[version].slice(0, 10)}">${day(DATES[version])}</time><a href="${REPO}/releases/tag/v${version}">Files</a></div>
          <div class="prose">${marked.parse(md).replace(/<h3 id="[^"]*"/g, '<h3')}</div>
        </section>`;
}).join('\n');

const pages = new Map();
for (const file of fs.readdirSync(path.join(HERE, 'pages')).filter((f) => f.endsWith('.html'))) {
  const { title, description, kind, body } = front(read(HERE, 'pages', file));
  const name = file.slice(0, -5);
  const url = name === 'index' ? '/' : name === 'docs' ? '/docs/' : `/${name}`;
  let inner = filled(body).replace('{{changes}}', () => changes).trimEnd();
  if (name === 'docs') inner = docs(url, title, inner, chapters[0]);
  pages.set(name === 'docs' ? 'docs/index.html' : file, layout({ url, title, description, body: inner, kind }));
}
chapters.forEach((c, i) => {
  const url = `/docs/${c.to}`;
  const title = c.title.replace(/`/g, '');
  pages.set(`docs/${c.to}.html`, layout({ url, title, description: `${title}, in Conn's docs.`, kind: 'docs', body: docs(url, title, marked.parse(c.text.trim()), chapters[i + 1]) }));
});
const urls = [...pages.keys(), 'play.html'].map((f) => `/${f.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '')}`).sort();
pages.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${ORIGIN}${u}</loc></url>`).join('\n')}\n</urlset>\n`);

// Every link of the site's own goes somewhere.
const ids = (html) => new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
for (const [file, html] of pages) {
  for (const [, href] of html.matchAll(/ (?:href|src|poster)="([/#][^"]*)"/g)) {
    if (/^#(logo|i)-/.test(href) || (href.startsWith('/docs/media/') && fs.existsSync(path.join(ROOT, href)))) continue;
    const [to, hash] = href.split('#');
    const at = to.split('?')[0];
    const target = at === '' ? file : at === '/' ? 'index.html' : at.endsWith('/') ? `${at.slice(1)}index.html` : /\.\w+$/.test(at) ? at.slice(1) : `${at.slice(1)}.html`;
    const text = pages.get(target) ?? (fs.existsSync(path.join(SITE, target)) ? '' : null);
    if (text === null) throw new Error(`${file}: nothing at ${href}`);
    if (hash && text && !ids(text).has(hash)) throw new Error(`${file}: no #${hash} in ${target}`);
  }
}

const check = process.argv.includes('--check');
let stale = 0;
for (const [file, html] of pages) {
  const at = path.join(SITE, file);
  if (check) { if (!fs.existsSync(at) || fs.readFileSync(at, 'utf8') !== html) { stale++; console.log(`stale: site/${file}`); } continue; }
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, html);
}
if (!check) for (const name of pictures) { fs.mkdirSync(path.join(SITE, 'docs/media'), { recursive: true }); fs.copyFileSync(path.join(ROOT, 'docs/media', name), path.join(SITE, 'docs/media', name)); }
if (check) { console.log(stale ? `${stale} to write: node scripts/site-pages/build.mjs` : `PASS all ${pages.size} pages are as they would be written`); process.exit(stale ? 1 : 0); }
console.log(`${pages.size} files written`);
