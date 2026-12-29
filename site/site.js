/* Every page but /play. The page works without it: the download links go to
   /download and the release page, and the film shows its first picture. */
const REPO = 'https://github.com/umarbashirr/Conn';
const all = (selector) => document.querySelectorAll(selector);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- downloads: the newest release's files, and the one for this computer ----
const FILES = { deb: /amd64\.deb$/i, appimage: /x86_64\.appimage$/i, exe: /x64\.exe$/i, setup: /^conn-setup\.exe$/i, dmg: /arm64\.dmg$/i };
const SYSTEMS = { linux: ['Linux', 'deb', 'linux'], windows: ['Windows', 'exe', 'windows'], mac: ['Mac', 'dmg', 'apple'] };

function system() {
  const id = navigator.userAgentData?.platform || navigator.userAgent;
  if (/android|cros|chrom(e|ium) os|iphone|ipad/i.test(id)) return null;
  return /windows/i.test(id) ? 'windows' : /mac/i.test(id) ? 'mac' : /linux/i.test(id) ? 'linux' : null;
}

const mine = system();
for (const card of all('[data-system]')) if (card.dataset.system === mine) card.querySelector('[data-yours]').hidden = false;
if (mine) for (const button of all('[data-get]')) {
  const [name, , logo] = SYSTEMS[mine];
  button.querySelector('[data-get-name]').textContent = `Download for ${name}`;
  button.querySelector('use').setAttribute('href', `#logo-${logo}`);
}

async function release() {
  const res = await fetch('https://api.github.com/repos/umarbashirr/Conn/releases/latest');
  if (!res.ok) return;
  const { tag_name: tag, assets } = await res.json();
  for (const el of all('[data-version]')) el.textContent = tag.replace(/^v/, '');
  const found = {};
  for (const [kind, name] of Object.entries(FILES)) found[kind] = assets.find((a) => name.test(a.name) && a.browser_download_url.startsWith(`${REPO}/`));
  for (const link of all('a[data-file]')) {
    const file = found[link.dataset.file];
    if (!file) continue;
    link.href = file.browser_download_url;
    const size = link.querySelector('.size');
    if (size) size.textContent = file.size < 1e6 ? `${Math.round(file.size / 1e3)} KB` : `${Math.round(file.size / 1e6)} MB`;
  }
  const own = mine && found[SYSTEMS[mine][1]];
  if (own) for (const button of all('[data-get]')) button.href = own.browser_download_url;
}
if (document.querySelector('[data-file], [data-get], [data-version]')) release().catch(() => {});

// ---- the headline: an answer edits it, the way an agent edits a file ----
const plan = document.querySelector('.plan');
if (plan) {
  const note = document.querySelector('.have-note');
  let settle;
  document.querySelector('.have').addEventListener('change', ({ target }) => {
    const next = target.dataset.plan;
    const was = plan.dataset.now ?? plan.textContent;
    plan.dataset.now = next;
    clearTimeout(settle);
    note.replaceChildren(document.getElementById(`have-${target.value}`).content.cloneNode(true));
    if (still) { plan.textContent = next; return; }
    const [del, ins] = [document.createElement('del'), document.createElement('ins')];
    [del.textContent, ins.textContent] = [was, next];
    plan.replaceChildren(del);
    settle = setTimeout(() => {
      plan.replaceChildren(ins);
      settle = setTimeout(() => { plan.textContent = next; }, 900);
    }, 260);
  });
}

// ---- the film: plays while it can be seen, unless told not to ----
for (const film of all('.film')) {
  const video = film.querySelector('video');
  const button = film.querySelector('button');
  let stopped = still;
  const show = () => { button.setAttribute('aria-pressed', String(video.paused)); button.setAttribute('aria-label', video.paused ? 'Play the film' : 'Pause the film'); };
  button.hidden = false;
  show();
  video.addEventListener('play', show);
  video.addEventListener('pause', show);
  button.addEventListener('click', () => { stopped = !video.paused; if (stopped) video.pause(); else video.play().catch(() => {}); });
  new IntersectionObserver(([seen]) => {
    if (!seen.isIntersecting) video.pause();
    else if (!stopped) video.play().catch(() => {});
  }, { threshold: 0.25 }).observe(video);
}

// ---- the small screen's menu: shut by Escape or a click beside it ----
const menu = document.querySelector('.top-menu');
document.addEventListener('click', ({ target }) => { if (!menu.contains(target)) menu.open = false; });
document.addEventListener('keydown', ({ key }) => { if (key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });

// ---- copy buttons ----
document.addEventListener('click', async ({ target }) => {
  const button = target.closest?.('[data-copy]');
  if (!button) return;
  const source = document.getElementById(button.dataset.copy);
  try { await navigator.clipboard.writeText(source.textContent.trim()); } catch { getSelection().selectAllChildren(source); return; }
  const say = (word, icon) => { button.querySelector('span').textContent = word; button.querySelector('use').setAttribute('href', `#i-${icon}`); };
  say('Copied', 'check');
  setTimeout(() => say('Copy', 'copy'), 1500);
});
