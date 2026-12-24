'use strict';
/* The commit of each model Conn downloads, so what is pushed to a model's repo
   later is never what gets loaded.

   This sits under the library's fetch and not in its `revision` option. The
   library still reads some files from main when that option is set, and it
   caches pinned files under another path, so every model already downloaded
   would be fetched again. */
const COMMITS = {
  'Xenova/whisper-tiny.en': '79fb389fc764e7c395bd330e9531d9d32ada7049',
  'Xenova/whisper-base.en': '95bf40a508535962c6483ead40270b2e32267508',
  'Xenova/whisper-small.en': 'fa16a75f5d91e83ecb6a2ccb690f14d91ef00ca4',
  'Xenova/bge-small-en-v1.5': 'ea104dacec62c0de699686887e3f920caeb4f3e3',
  'Xenova/multilingual-e5-small': '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
};

const pinned = (fetch) => async (url, init) => {
  const [, repo, file] = /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/main\/(.+)$/.exec(String(url)) || [];
  if (!Object.hasOwn(COMMITS, repo || '')) throw new Error(`Conn has no pinned commit for ${url}`);
  return fetch(`https://huggingface.co/${repo}/resolve/${COMMITS[repo]}/${file}`, init);
};

module.exports = { pinned };
