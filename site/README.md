# site/

Static site, served as it is. The home page is a small 3D game played by scrolling: you pick a teammate and walk it over seven islands, and five of them are a small game about one real feature. The page is complete without the 3D and readable without JavaScript: the sections, the downloads and the FAQ are plain HTML, and every download link points at the releases page.

## Files

- `index.html` is the home page: copy, install commands, social meta tags and the hidden SVG sprite that icons and logos live in. Each `section.level` is one island. `[data-game]` marks where its game goes.
- `styles.css` is shared by every page: colours, type, buttons, header, footer and documents. `play.css` is the home page's: the display along the top, the cards, the games and the sections after the walk.
- `world.js` is **built**. Its source is `scripts/site-world/src`; never edit it here. `world.bin` holds the characters' bodies, exported from Blender. `bots/*.webp` are the twelve faces and `og.png` is the social preview, both drawn by the page itself. See "The world" below.
- `download.js` detects the visitor's platform, reads the latest GitHub release, and fills in links, file names, sizes and the version. It also runs the copy buttons.
- `page.js` reads the repo's star count from the GitHub API and shows it in each `[data-stars]` badge. A badge stays hidden if the request fails or the count is zero.
- `pricing.html`, `privacy.html`, `terms.html` and `contact.html` are the footer pages. Cloudflare serves each at its path without `.html`. They share the header, footer, `styles.css` and `page.js`, so a change to the header or footer goes in all of them.
- `apt/` is the signed package list behind `apt install conn`, **written** by `scripts/apt-repo.sh` after each desktop release. `_redirects` sends apt's download of the `.deb` on to the GitHub release, so no package is stored here.
- `robots.txt`, `sitemap.xml` and `llms.txt` are for crawlers and AI agents. Add a new page to `sitemap.xml` and `llms.txt`.
- `_headers` sets cache and security headers on Cloudflare, including a Content-Security-Policy that lets only this folder's own files run as scripts. `node scripts/site-csp-check.mjs` opens every page under it; run it after a change to what a page loads. `vercel.json` and `.htaccess` set cache headers on Vercel and Hostinger.
- `mark.webp` is the logo in the header and footer, drawn by `scripts/mascots/mark.mjs`. `favicon.png` is the tab icon, drawn by `scripts/make-icon.js`.

Edit visitor copy in `index.html`. Change an install command in `code#cmd-linux` or `code#cmd-windows`. Every copy button reads its command from the element named in `data-copy`. There is no macOS install command; Mac users download the .dmg.

The site is live at https://useconn.dev. A change here goes live only when it is deployed by hand. See "How to deploy this folder to Cloudflare".

## The world

Everything is in `scripts/site-world`, which has its own `package.json` (three.js and esbuild; run `npm install` there once).

| Command | Does |
| --- | --- |
| `npm run build` | Bundles `src/` into `site/world.js`. Commit the result. |
| `npm run models` | Exports the bodies from Blender into `site/world.bin`. Only when `src/shared/bot-bodies.js` changed. |
| `npm run pictures` | Draws `site/bots/*.webp` and `site/og.png` with Google Chrome. After a change to how the characters or the first island look. |

- `src/data.js` is the words: roles, jobs, routines, permission requests. Roles, names, marks and the jobs each one refuses match `src/shared/teammate-templates.js`.
- `src/world.js` is the scene and camera, `src/bot.js` one character, `src/games.js` the five games, `src/sound.js` the sounds and `src/tune.js` the music (both made in code, with no audio files, and off on every visit until asked for), and `src/main.js` ties them to the page.
- The scroll position is the only state of the walk. Nothing captures the wheel. A level holds still for 30% of a screen, and the space between two levels is the bridge.
- With reduced motion the camera and character cut instead of moving. Without WebGL (or with `?flat`) the cards stack as an ordinary page. A slow machine gets a softer picture, then no shadows.
- `?debug` puts `window.play` on the page.
- Keep lights in the scene's root and always visible. three.js prepares every shader again when the number of lights changes, which stops the walk for a second.

## How download.js reads the page

The HTML declares what each element is. The script fills values and changes no layout.

| Hook | What the script does |
| --- | --- |
| `a[data-file="deb\|appimage\|exe"]` | Sets `href` to the release asset and adds `download`. Without that file in the release, it removes `download`, sets `data-absent` and applies the two hooks below. |
| `data-absent-href="#download"` on a `data-file` link | When the file is absent, `href` becomes this value. The link stays clickable. |
| `data-absent-label="Not in this release"` on an element inside a `data-file` link | When the file is absent, the element's text becomes this value and the link gets `aria-disabled="true"` and `tabindex="-1"`. The `href` stays on the releases page. CSS styles `a[data-absent]` as an inactive button. |
| `[data-file-name="..."]` | Sets the text to the asset name. Hidden when the file is absent, because the name in the HTML is a past release's value. |
| `[data-file-size="..."]` | Sets the text to the size in MB. CSS hides the element while it is empty. Hidden when the file is absent. |
| `[data-hero-note]` | The line under the first download button. Shows the text from `heroOf` when the platform's file is missing from the release, and stays hidden otherwise. |
| `[data-version]` | Sets the text to the release version, without the leading `v`. |
| `[data-for="linux windows other"]` | Hides the element unless the detected platform is listed. |
| `[data-platform="linux\|windows\|mac"]` | Sets `data-detected` on the card that matches the platform. CSS draws the "Your system" badge from it. |
| `[data-os]` | Sets the platform name, which is the detected platform on the nav button and the hero look on the hero button. CSS sizes the logo from it. |
| `use[data-logo]` | Points at the platform's logo symbol in the sprite. |
| `.dl-button` | Every one takes the hero look: `data-os`, label, logo, `href` and `download`. The script also sets `data-state` while the click animation plays. |
| `[data-copy="id"]` | Copies the text of the element with that id, then shows "Copied" for 1.5 seconds. |

The Android card is static: its link, file name and size point at the `mobile-v0.3.0` release by hand, because that release is not the latest one the script reads. Edit them in `index.html` when a new APK ships.

Platforms are `linux`, `windows`, `mac` and `other`. macOS gets the Apple silicon `.dmg`. iOS, Android, ChromeOS and anything unrecognised count as `other`, and the hero button then scrolls to `#download`. The `FILES` table in `download.js` holds, for each file, the pattern that picks the release asset and the noun the page uses for it. Windows gets `conn-setup.exe`, the small installer window, or the full `x64.exe` from a release that has no window. The file names in `index.html` are a past release's values and the sizes start empty. The script fills both when the release lists that file.

The release has three states. Unknown means the GitHub request has not answered or failed, because of a rate limit or no network. The page keeps what it rendered, with the platform's label and every download link on the releases page. A file that is present gets its asset URL and `download` on every link, and its name and size. A file that is absent gets the treatment its elements declare, and the hero falls back to "See all downloads" with a note such as "The Windows installer isn't in v0.19.2 yet." Uploading a missing file to the release changes the page with no code change.

## How to deploy this folder to Cloudflare

The live site is https://useconn.dev, the `conn-site` Worker on Cloudflare. It has no code, only these files. It is not linked to this repo, so a change to `site/` goes live only when someone deploys it. Run these in this folder:

| Command | Does |
| --- | --- |
| `npx wrangler login` | Signs in to Cloudflare, once per computer. |
| `npx wrangler dev` | Serves the site locally the way Cloudflare does, with `_headers` and paths without `.html`. |
| `npx wrangler versions upload --preview-alias next` | Puts the folder at a preview address and leaves the live site alone. |
| `npx wrangler deploy` | Publishes the folder to useconn.dev. |
| `npx wrangler rollback` | Puts the version before it back. |

`wrangler.jsonc` names the project and its domain. `.assetsignore` lists the files here that must not be served. `www.useconn.dev` redirects to `useconn.dev` with a redirect rule in the Cloudflare dashboard.

## How to deploy this folder to Vercel

1. Create a Vercel project from this git repo, or upload this `site/` directory.
2. If the project root is the parent repo, set the Root Directory to `site`.
3. Set Framework Preset to Other.
4. Leave the build command empty.
5. Set the output directory to `.`.
6. Deploy.

Vercel serves `index.html` at `/` and the other files by name.

## How to deploy this folder to Hostinger

Upload the contents of this folder, not the folder itself, into the site's `public_html`. Everything goes up, `.htaccess` included, except `README.md` and `vercel.json`.

`.htaccess` does what `vercel.json` does on Vercel: it makes browsers re-check every file on each visit, so an update shows up at once. It also turns off directory listings. It is a dotfile, so turn on hidden files in the File Manager, or in your FTP client, to see it.

Do not point Hostinger's Git deployment at this repository. It deploys the whole repository into `public_html`, which would publish the app source and scripts along with the page.

Turn on SSL and Force HTTPS in hPanel. The page loads its fonts from Google Fonts and its release data from the GitHub API, both over HTTPS.
