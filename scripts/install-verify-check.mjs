/* install.sh and install.ps1 install only the file GitHub lists. install.sh
   runs whole, on a throwaway HOME, with a stand-in curl; install.ps1's own
   check runs when this computer has PowerShell. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = path.join(ROOT, 'install.sh');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-install-check-'));
const at = (...p) => path.join(scratch, ...p);
const pass = (name) => console.log(`PASS ${name}`);
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
fs.mkdirSync(at('bin'));
const tool = (name, body) => fs.writeFileSync(at('bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

// An "AppImage" that unpacks itself the way a real one does.
const image = (name, says) => fs.writeFileSync(at(name), `#!/bin/sh\nmkdir -p squashfs-root\necho '#${says}' > squashfs-root/conn\nchmod 755 squashfs-root/conn\n`);
image('good', 'released');
image('planted', 'planted');
const GOOD = sha(at('good'));

// GitHub's own layout: one field a line, the digest above the address.
const release = (digest) => `{
  "tag_name": "v9.9.9",
  "assets": [
    {
      "name": "conn-9.9.9-amd64.deb",
      "digest": "sha256:${'1'.repeat(64)}",
      "browser_download_url": "https://x/conn-9.9.9-amd64.deb"
    },
    {
      "name": "conn-9.9.9-x86_64.AppImage",
      "digest": ${digest ? `"sha256:${digest}"` : 'null'},
      "browser_download_url": "https://x/conn-9.9.9-x86_64.AppImage"
    },
    {
      "name": "SHA256SUMS",
      "digest": "sha256:${'2'.repeat(64)}",
      "browser_download_url": "https://x/SHA256SUMS"
    }
  ]
}`;
tool('curl', `out= url=
while [ $# -gt 0 ]; do case $1 in -o) out=$2; shift ;; http*) url=$1 ;; esac; shift; done
case $url in
  */releases/*) cat '${at('release.json')}' ;;
  *.AppImage) if [ -n "$out" ]; then cp "$SERVED" "$out"; else cat "$SERVED"; fi ;;
  *) exit 22 ;;
esac`);
tool('uname', 'case $1 in -m) echo x86_64 ;; *) echo Linux ;; esac');
tool('ldd', 'exit 0');
tool('sudo', `echo "$@" >> '${at('sudo.log')}'; exit 1`);

let homes = 0;
function install(args, { serves = 'good', digest = GOOD } = {}) {
  const home = at(`home${homes += 1}`);
  fs.mkdirSync(home);
  fs.writeFileSync(at('release.json'), release(digest));
  const env = { ...process.env, HOME: home, TMPDIR: scratch, SHELL: '/bin/sh', PATH: `${at('bin')}:${process.env.PATH}`, SERVED: at(serves), CONN_INSTALL_FROM_TAG: 'v9.9.9' };
  const run = spawnSync('sh', [INSTALL, '--user', ...args], { env, encoding: 'utf8' });
  let app = '';
  try { app = fs.readFileSync(path.join(home, '.local/lib/conn/conn'), 'utf8'); } catch {}
  return { code: run.status, out: run.stdout + run.stderr, app };
}

try {
  let r = install([]);
  assert.ok(r.code === 0 && r.app.includes('released'), r.out);
  pass('install.sh installs the file GitHub lists');

  r = install([], { serves: 'planted' });
  assert.ok(r.code !== 0 && !r.app && /not the file GitHub lists/.test(r.out), `installed other bytes: ${r.out}`);
  pass('and refuses other bytes under its name');

  r = install([], { digest: null });
  assert.ok(r.code !== 0 && !r.app && /no checksum/.test(r.out), r.out);
  pass('and refuses a release with no checksum');

  fs.copyFileSync(at('planted'), at('conn-9.9.9.AppImage'));
  r = install(['--file', at('conn-9.9.9.AppImage'), '--sha256', GOOD]);
  assert.ok(r.code !== 0 && !r.app, r.out);
  r = install(['--file', at('conn-9.9.9.AppImage'), '--sha256', '']);
  assert.ok(r.code !== 0 && !r.app, r.out);
  r = install(['--file', at('conn-9.9.9.AppImage')]);
  assert.ok(r.code === 0 && r.app.includes('planted'), r.out);
  pass('--file is held to --sha256, and still takes a file of your own');

  // A stand-in that says who may read the copy while it is checked.
  tool('sha256sum', `stat -c %a "$1" > '${at('mode')}'; exec /usr/bin/sha256sum "$@"`);
  fs.chmodSync(at('conn-9.9.9.AppImage'), 0o600);
  r = install(['--file', at('conn-9.9.9.AppImage'), '--sha256', GOOD]);
  assert.ok(r.code !== 0 && !r.app, r.out);
  assert.equal(fs.readFileSync(at('mode'), 'utf8').trim(), '600', 'the copy is opened to others before it is checked');
  pass('a private file handed to it stays private until it passes');

  // The system-wide install, on a copy of install.sh whose folders are here, as
  // a person with a stand-in sudo that marks what it runs. The AppImage says
  // who unpacked it, and in whose folder.
  const root = at('root');
  const system = fs.readFileSync(INSTALL, 'utf8').replace(/^(PREFIX|BIN|DESKTOP|ICON)=\/(opt|usr)/gm, `$1=${root}/$2`).replace('BASE=/var/tmp', `BASE=${scratch}`)
    .replaceAll('/usr/bin/conn ]', `${root}/usr/bin/conn ]`).replaceAll('-e /opt/conn', `-e ${root}/opt/conn`);
  assert.ok(!/^\w+=\/(opt|usr)/m.test(system));
  fs.writeFileSync(at('system.sh'), system);
  tool('dpkg-query', 'exit 1');
  tool('chown', 'exit 0');
  tool('sudo', `case $1 in -v) exit 0 ;; mktemp) d=$("$@") && echo "$d" >> '${at('roots.log')}' && echo "$d"; exit ;; esac
AS_ROOT=1 exec "$@"`);
  fs.writeFileSync(at('unpacks'), `#!/bin/sh\nmkdir -p squashfs-root/sub\nchmod 777 squashfs-root/sub\necho "#root=$AS_ROOT in $PWD" > squashfs-root/conn\nchmod 755 squashfs-root/conn\ntouch squashfs-root/chrome-sandbox\n`);
  fs.writeFileSync(at('release.json'), release(sha(at('unpacks'))));
  fs.mkdirSync(at('someone'));
  const run = spawnSync('sh', [at('system.sh'), '--system'], {
    encoding: 'utf8',
    env: { ...process.env, HOME: at('someone'), TMPDIR: at('someone'), SHELL: '/bin/sh', PATH: `${at('bin')}:${process.env.PATH}`, SERVED: at('unpacks'), CONN_INSTALL_FROM_TAG: 'v9.9.9' },
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const [made] = fs.readFileSync(at('roots.log'), 'utf8').trim().split('\n');
  assert.equal(fs.readFileSync(path.join(root, 'opt/conn/conn'), 'utf8').trim(), `#root=1 in ${made}`);
  assert.ok(!fs.existsSync(made), 'the folder is left behind');
  assert.equal(fs.statSync(path.join(root, 'opt/conn/sub')).mode & 0o022, 0, 'others can write in the installed tree');
  assert.equal(fs.statSync(path.join(root, 'opt/conn/chrome-sandbox')).mode & 0o7777, 0o4755);
  assert.equal(fs.readFileSync(path.join(root, 'opt/conn/.conn-version'), 'utf8'), '9.9.9');
  pass('with root, it is downloaded, checked and unpacked in a folder only root can write');

  if (spawnSync('pwsh', ['-v']).error) console.log('SKIP install.ps1: needs PowerShell');
  else {
    const ps = `$t = [Management.Automation.Language.Parser]::ParseFile('${path.join(ROOT, 'install.ps1')}', [ref]$null, [ref]$null)
$f = $t.Find({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-Download' }, $true)
. ([scriptblock]::Create($f.Extent.Text))
foreach ($d in 'sha256:${GOOD}', 'sha256:${'0'.repeat(64)}', $null) { Test-Download '${at('good')}' ([pscustomobject]@{ digest = $d }) }`;
    const run = spawnSync('pwsh', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
    assert.deepEqual(run.stdout.trim().split(/\s+/), ['True', 'False', 'False'], run.stderr);
    pass('install.ps1 tells the listed file from any other');
  }
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
