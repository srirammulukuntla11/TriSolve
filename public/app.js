const STORAGE_RECENT = 'dsa_finder_recent_v1';
const STORAGE_THEME = 'dsa_finder_theme_v2';

const htmlEl = document.documentElement;
const themeToggleBtn = document.getElementById('themeToggleBtn');
const themeIconSun = document.getElementById('themeIconSun');
const themeIconMoon = document.getElementById('themeIconMoon');

const searchSection = document.getElementById('searchSection');
const searchForm = document.getElementById('searchForm');
const searchInput = document.getElementById('searchInput');
const searchBtn = document.getElementById('searchBtn');
const btnLabel = searchBtn.querySelector('.btn-label');
const spinner = searchBtn.querySelector('.spinner');
const clearBtn = document.getElementById('clearBtn');
const exampleChips = document.getElementById('exampleChips');
const recentRow = document.getElementById('recentRow');
const recentChips = document.getElementById('recentChips');
const clearRecentBtn = document.getElementById('clearRecentBtn');

const emptyFeatures = document.getElementById('emptyFeatures');
const controlsBar = document.getElementById('controlsBar');
const statusText = document.getElementById('statusText');
const difficultyFilter = document.getElementById('difficultyFilter');
const openAllBtn = document.getElementById('openAllBtn');
const popupBanner = document.getElementById('popupBanner');
const popupBannerText = document.getElementById('popupBannerText');
const popupBannerLinks = document.getElementById('popupBannerLinks');
const dismissPopupBanner = document.getElementById('dismissPopupBanner');
const resultsGrid = document.getElementById('resultsGrid');
const toastEl = document.getElementById('toast');

let latestData = null;
let activeDiff = 'all';
let toastTimer = null;

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2400);
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

/* Theme management */
function applyTheme(theme) {
  htmlEl.setAttribute('data-theme', theme);
  const isLight = theme === 'light';
  themeIconSun.classList.toggle('hidden', !isLight);
  themeIconMoon.classList.toggle('hidden', isLight);
  try {
    localStorage.setItem(STORAGE_THEME, theme);
  } catch {
    // Ignore storage error
  }
}

function initTheme() {
  let saved = 'light';
  try {
    saved = localStorage.getItem(STORAGE_THEME) || 'light';
  } catch {
    saved = 'light';
  }
  applyTheme(saved === 'dark' ? 'dark' : 'light');
}

themeToggleBtn.addEventListener('click', () => {
  const next = htmlEl.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  applyTheme(next);
});

/* Recent searches */
function saveRecentSearch(query) {
  const list = loadJson(STORAGE_RECENT, []).filter((q) => q.toLowerCase() !== query.toLowerCase());
  list.unshift(query);
  saveJson(STORAGE_RECENT, list.slice(0, 6));
  renderRecentSearches();
}

function renderRecentSearches() {
  const list = loadJson(STORAGE_RECENT, []);
  recentChips.innerHTML = '';
  if (list.length === 0) {
    recentRow.classList.add('hidden');
    return;
  }
  recentRow.classList.remove('hidden');
  for (const q of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.textContent = q;
    btn.addEventListener('click', () => runSearch(q));
    recentChips.appendChild(btn);
  }
}

clearRecentBtn.addEventListener('click', () => {
  saveJson(STORAGE_RECENT, []);
  renderRecentSearches();
});

/* Difficulty helpers */
function normalizeDifficulty(difficulty) {
  const d = (difficulty || '').toLowerCase();
  if (d.includes('easy') || d.includes('basic') || d.includes('school')) return 'easy';
  if (d.includes('medium')) return 'medium';
  if (d.includes('hard')) return 'hard';
  if (d.startsWith('rating ')) {
    const num = Number(d.replace('rating ', ''));
    if (Number.isFinite(num)) {
      if (num < 1300) return 'easy';
      if (num < 1800) return 'medium';
      return 'hard';
    }
  }
  return 'other';
}

function diffClass(difficulty) {
  const cat = normalizeDifficulty(difficulty);
  if (cat === 'easy') return 'diff-easy';
  if (cat === 'medium') return 'diff-medium';
  if (cat === 'hard') return 'diff-hard';
  return 'diff-other';
}

function matchesFilter(item) {
  if (activeDiff === 'all') return true;
  return normalizeDifficulty(item.difficulty) === activeDiff;
}

/* Loading & Render */
function setLoading(isLoading) {
  searchBtn.disabled = isLoading;
  spinner.classList.toggle('hidden', !isLoading);
  btnLabel.textContent = isLoading ? 'Searching' : 'Search';
}

function showLoading() {
  searchSection.classList.remove('is-hero');
  emptyFeatures.classList.add('hidden');
  controlsBar.classList.remove('hidden');
  popupBanner.classList.add('hidden');
  resultsGrid.classList.remove('hidden');
  openAllBtn.classList.add('hidden');
  statusText.textContent = 'Searching LeetCode, GeeksforGeeks, and CodeChef...';

  for (const id of ['lcResults', 'gfgResults', 'ccResults']) {
    document.getElementById(id).innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
  }
}

function renderPlatformColumn(config, platformData) {
  const listEl = document.getElementById(config.listId);
  const countEl = document.getElementById(config.countId);
  const fallbackEl = document.getElementById(config.fallbackId);

  fallbackEl.href = platformData.fallbackUrl;
  listEl.innerHTML = '';

  const rawResults = platformData.results || [];
  const filtered = rawResults.filter(matchesFilter);

  countEl.textContent =
    activeDiff === 'all'
      ? `${rawResults.length} ${rawResults.length === 1 ? 'match' : 'matches'}`
      : `${filtered.length} of ${rawResults.length}`;

  if (!platformData.ok) {
    const errBox = document.createElement('div');
    errBox.className = 'empty-state';
    errBox.textContent = `Could not reach ${config.label} right now. `;
    const link = document.createElement('a');
    link.href = platformData.fallbackUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `Search directly on ${config.label} ↗`;
    errBox.append(document.createElement('br'), link);
    listEl.appendChild(errBox);
    return 0;
  }

  if (filtered.length === 0) {
    const emptyBox = document.createElement('div');
    emptyBox.className = 'empty-state';
    emptyBox.textContent =
      rawResults.length > 0
        ? `No ${activeDiff} matches found on ${config.label}.`
        : `No direct match found on ${config.label}.`;
    const link = document.createElement('a');
    link.href = platformData.fallbackUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `Browse on ${config.label} ↗`;
    emptyBox.append(document.createElement('br'), link);
    listEl.appendChild(emptyBox);
    return 0;
  }

  filtered.forEach((item, index) => {
    const isBest = index === 0 && activeDiff === 'all';
    const card = document.createElement('div');
    card.className = `problem-card${isBest ? ' is-best' : ''}`;
    card.style.animationDelay = `${index * 35}ms`;

    const cardTop = document.createElement('div');
    cardTop.className = 'card-top';

    const title = document.createElement('a');
    title.className = 'problem-title';
    title.href = item.url;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
    title.textContent = item.title;
    cardTop.appendChild(title);

    if (isBest) {
      const bestTag = document.createElement('span');
      bestTag.className = 'best-tag';
      bestTag.textContent = 'Best';
      cardTop.appendChild(bestTag);
    }

    const meta = document.createElement('div');
    meta.className = 'problem-meta';

    const badge = document.createElement('span');
    badge.className = `diff-pill ${diffClass(item.difficulty)}`;
    badge.textContent = item.difficulty || 'Practice';
    meta.appendChild(badge);

    if (item.meta) {
      const info = document.createElement('span');
      info.className = 'meta-stat';
      info.textContent = item.meta;
      meta.appendChild(info);
    }

    if (item.paidOnly) {
      const paid = document.createElement('span');
      paid.textContent = '· Premium';
      meta.appendChild(paid);
    }

    const footer = document.createElement('div');
    footer.className = 'card-footer';

    const tools = document.createElement('div');
    tools.className = 'card-tools';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'card-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.url);
        copyBtn.textContent = '✓ Copied';
        showToast('Problem URL copied');
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
      } catch {
        showToast('Could not copy link');
      }
    });

    tools.append(copyBtn);

    const solve = document.createElement('a');
    solve.className = 'solve-btn';
    solve.href = item.url;
    solve.target = '_blank';
    solve.rel = 'noopener noreferrer';
    solve.textContent = 'Solve ↗';

    footer.append(tools, solve);
    card.append(cardTop, meta, footer);
    listEl.appendChild(card);
  });

  return filtered.length;
}

function renderResults(data) {
  latestData = data;
  const { leetcode, gfg, codechef } = data.platforms;

  const shownCount =
    renderPlatformColumn({ label: 'LeetCode', listId: 'lcResults', countId: 'lcCount', fallbackId: 'lcFallback' }, leetcode) +
    renderPlatformColumn({ label: 'GeeksforGeeks', listId: 'gfgResults', countId: 'gfgCount', fallbackId: 'gfgFallback' }, gfg) +
    renderPlatformColumn({ label: 'CodeChef', listId: 'ccResults', countId: 'ccCount', fallbackId: 'ccFallback' }, codechef);

  const timing = data.cached
    ? 'instant cache'
    : typeof data.elapsedMs === 'number'
      ? `${(data.elapsedMs / 1000).toFixed(2)}s`
      : '';

  statusText.textContent = `${shownCount} ${shownCount === 1 ? 'link' : 'links'} for "${data.query}"${timing ? ` · ${timing}` : ''}`;

  const hasAny = [leetcode, gfg, codechef].some((p) => (p.results?.length || 0) > 0 || p.fallbackUrl);
  openAllBtn.classList.toggle('hidden', !hasAny);
}

async function runSearch(rawQuery) {
  const query = rawQuery.trim();
  if (!query) {
    searchInput.focus();
    return;
  }

  searchInput.value = query;
  clearBtn.classList.remove('hidden');
  setLoading(true);
  showLoading();

  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Search failed');
    }
    saveRecentSearch(query);
    renderResults(data);
  } catch (err) {
    statusText.textContent = `Error: ${err.message}`;
    for (const id of ['lcResults', 'gfgResults', 'ccResults']) {
      document.getElementById(id).innerHTML = `<div class="empty-state">Search failed. Please try again.</div>`;
    }
  } finally {
    setLoading(false);
  }
}

/* Events */
searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  runSearch(searchInput.value);
});

searchInput.addEventListener('input', () => {
  clearBtn.classList.toggle('hidden', searchInput.value.length === 0);
});

clearBtn.addEventListener('click', () => {
  searchInput.value = '';
  clearBtn.classList.add('hidden');
  searchInput.focus();
});

exampleChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (chip?.dataset.query) runSearch(chip.dataset.query);
});

difficultyFilter.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  activeDiff = btn.dataset.diff || 'all';
  for (const el of difficultyFilter.querySelectorAll('.seg-btn')) {
    el.classList.toggle('active', el === btn);
  }
  if (latestData) renderResults(latestData);
});

openAllBtn.addEventListener('click', () => {
  if (!latestData) return;
  const { leetcode, gfg, codechef } = latestData.platforms;
  const pickTop = (label, plat) => {
    const filtered = (plat.results || []).filter(matchesFilter);
    const url = filtered[0]?.url || plat.results?.[0]?.url || plat.fallbackUrl;
    return url ? { label, url } : null;
  };
  const targets = [
    pickTop('LeetCode', leetcode),
    pickTop('GeeksforGeeks', gfg),
    pickTop('CodeChef', codechef),
  ].filter(Boolean);

  const blocked = [];
  for (const target of targets) {
    const win = window.open(target.url, '_blank');
    if (win) {
      try { win.opener = null; } catch {}
    } else {
      blocked.push(target);
    }
  }

  if (blocked.length > 0) {
    popupBannerText.textContent =
      `Browser blocked ${blocked.length} tab(s) (browsers allow only 1 tab per click by default). Allow pop-ups in your address bar to open all 3 at once, or open the remaining:`;
    popupBannerLinks.innerHTML = '';
    for (const item of blocked) {
      const a = document.createElement('a');
      a.className = 'solve-btn';
      a.href = item.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = `Open ${item.label} ↗`;
      popupBannerLinks.appendChild(a);
    }
    popupBanner.classList.remove('hidden');
  } else {
    popupBanner.classList.add('hidden');
  }
});

dismissPopupBanner.addEventListener('click', () => {
  popupBanner.classList.add('hidden');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.activeElement === searchInput && searchInput.value) {
      searchInput.blur();
    }
    return;
  }
  if (e.key === '/' && document.activeElement !== searchInput) {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
  }
});

initTheme();
renderRecentSearches();
