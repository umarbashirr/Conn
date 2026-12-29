# site/

Static site, served as it is. The home page, the docs, the changelog and the small pages are **written by a script**. The 3D game that used to be the home page is at `/play`.

## Files

- `index.html`, `download.html`, `pricing.html`, `security.html`, `compare.html`, `changelog.html`, `contact.html`, `privacy.html`, `terms.html`, `docs/` and `sitemap.xml` are **built**. Never edit them here. See "The pages" below.
- `site.css` and `site.js` are theirs: colours, type and layout, and the headline that answers which plan you have, the film's button, the downloads and the copy buttons.
- `media/` is the film and the pictures of the app, and `og.png` the card shown when the site is shared. All are made by `media.mjs`.
- `fonts/` holds the fonts, so no page asks Google for them.
- `play.html` is the game: copy, install commands and the hidden SVG sprite that icons and logos live in. Each `section.level` is one island. `[data-game]` marks where its game goes. The other pages take their platform logos from it.
- `styles.css` and `play.css` are the game's.
- `world.js` is **built**. Its source is `scripts/site-world/src`; never edit it here. `world.bin` holds the characters' bodies, exported from Blender. `bots/*.webp` are the twelve faces and `og-play.png` is its social preview, both drawn by the page itself. See "The world" below.
- `download.js` is the game's. It detects the visitor's platform, reads the latest GitHub release, and fills in links, file names, sizes and the version. It also runs the copy buttons.
- `page.js` is the game's. It reads the repo's star count from the GitHub API and shows it in each `[data-stars]` badge. A badge stays hidden if the request fails or the count is zero.
- `apt/` is the signed package list behind `apt install conn`, **written** by `scripts/apt-repo.sh` after each desktop release. `_redirects` sends apt's download of the `.deb` on to the GitHub release, so no package is stored here.
- `robots.txt`, `sitemap.xml` and `llms.txt` are for crawlers and AI agents. Add a new page to `llms.txt`; the sitemap is built.
- `_headers` sets cache and security headers on Cloudflare, including a Content-Security-Policy that lets only this folder's own files run as scripts. `node scripts/site-csp-check.mjs` opens every page under it; run it after a change to what a page loads. `vercel.json` and `.htaccess` set cache headers on Vercel and Hostinger.
- `mark.webp` is the logo in the header and footer, drawn by `scripts/mascots/mark.mjs`. `favicon.png` is the tab icon, drawn by `scripts/make-icon.js`.

Edit the game's copy in `play.html`. An install command is there in `code#cmd-linux` or `code#cmd-windows`, and in `scripts/site-pages/pages/download.html`. Every copy button reads its command from the element named in `data-copy`. There is no macOS install command; Mac users download the .dmg.

The site is live at https://useconn.dev. A change here goes live only when it is deployed by hand. See "How to deploy this folder to Cloudflare".

## The pages

| Command | Does |
| --- | --- |
| `node scripts/site-pages/build.mjs` | Writes the pages from `scripts/site-pages/pages/`, `docs/guide.md` and `.github/release-notes/`. It stops at a link of ours that goes nowhere. Commit the result. |
| `node scripts/site-pages/build.mjs --check` | Says whether `site/` has them as they would be written. |
| `node scripts/site-pages/media.mjs <folder>` | Cuts the pictures and the film from the ones the editor's `conn/pictures.mjs` took, in the `conn-ide` repo, and draws `og.png`. |

After a release, add its date to `scripts/site-pages/release-dates.json` and build.

## The world

Everything is in `scripts/site-world`, which has its own `package.json` (three.js and esbuild; run `npm install` there once).

| Command | Does |
| --- | --- |
| `npm run build` | Bundles `src/` into `site/world.js`. Commit the result. |
| `npm run models` | Exports the bodies from Blender into `site/world.bin`. Only when `src/shared/bot-bodies.js` changed. |
| `npm run pictures` | Draws `site/bots/*.webp` and `site/og-play.png` with Google Chrome. After a change to how the characters or the first island look. |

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

The Android card is static: its link, file name and size point at the `mobile-v0.3.0` release by hand, because that release is not the latest one the script reads. Edit them in `play.html` when a new APK ships.

Platforms are `linux`, `windows`, `mac` and `other`. macOS gets the Apple silicon `.dmg`. iOS, Android, ChromeOS and anything unrecognised count as `other`, and the hero button then scrolls to `#download`. The `FILES` table in `download.js` holds, for each file, the pattern that picks the release asset and the noun the page uses for it. Windows gets `conn-setup.exe`, the small installer window, or the full `x64.exe` from a release that has no window. The file names in `play.html` are a past release's values and the sizes start empty. The script fills both when the release lists that file.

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

Turn on SSL and Force HTTPS in hPanel. The page loads its release data from the GitHub API over HTTPS.
