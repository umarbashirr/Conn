/* On every page: how many stars the repository has. */
fetch('https://api.github.com/repos/umarbashirr/Conn')
  .then((r) => (r.ok ? r.json() : null))
  .then((repo) => {
    const n = repo?.stargazers_count;
    if (typeof n !== 'number' || n < 1) return;
    for (const badge of document.querySelectorAll('[data-stars]')) {
      badge.querySelector('[data-stars-count]').textContent = n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
      badge.setAttribute('aria-label', `${n} stars`);
      badge.hidden = false;
    }
  })
  .catch(() => {});
