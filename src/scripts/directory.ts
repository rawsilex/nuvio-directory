import { copyText } from './client';
import { initMobileNav } from './mobile-nav';

const getById = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T | null;

const rootDataset = document.documentElement.dataset;
const themeBtn = getById('theme-toggle');

const storageTheme = (value?: string): string | null => {
  try {
    if (value) { localStorage.setItem('nuvio-theme', value); return value; }
    return localStorage.getItem('nuvio-theme');
  } catch { return null; }
};

const applyTheme = (mode: 'dark' | 'light') => {
  rootDataset.theme = mode;
  if (themeBtn) themeBtn.ariaLabel = `${mode === 'dark' ? 'Light' : 'Dark'} theme`;
};

if (themeBtn) {
  applyTheme(rootDataset.theme === 'dark' ? 'dark' : 'light');
  themeBtn.onclick = () => {
    const next = rootDataset.theme === 'dark' ? 'light' : 'dark';
    storageTheme(next);
    applyTheme(next);
  };
  matchMedia('(prefers-color-scheme: dark)').onchange = (e) => {
    const saved = storageTheme();
    if (!saved || saved === 'auto') applyTheme(e.matches ? 'dark' : 'light');
  };
}

const handleBrokenImage = (target: EventTarget | null) => {
  if (!(target instanceof HTMLImageElement) || !('imgFallback' in target.dataset)) return;
  const placeholder = target.nextElementSibling;
  if (placeholder?.hasAttribute('data-img-placeholder')) { target.hidden = true; placeholder.removeAttribute('hidden'); }
  else target.remove();
};

document.addEventListener('error', (e) => handleBrokenImage(e.target), true);
document.addEventListener('load', (e) => {
  if (e.target instanceof HTMLImageElement && 'imgFallback' in e.target.dataset && e.target.naturalWidth < 2) handleBrokenImage(e.target);
}, true);
for (const img of document.images) if (img.complete && img.naturalWidth < 2) handleBrokenImage(img);

const sendBeaconEvent = (event: string, slug?: string) =>
  navigator.sendBeacon?.('/api/t/', JSON.stringify({ event, slug }));

const detailSlug = document.querySelector<HTMLElement>('[data-detail-slug]')?.dataset.detailSlug;
sendBeaconEvent(detailSlug ? 'detail' : 'view', detailSlug);

const bannerEl = document.querySelector<HTMLElement>('[data-banner-id]');
if (bannerEl) {
  try { if (sessionStorage.getItem(`nv-banner-${bannerEl.dataset.bannerId}`) === '1') bannerEl.remove(); } catch {}
}

const routeBar = getById('route-progress');
addEventListener('pageshow', () => { if (routeBar) delete routeBar.dataset.loading; });

initMobileNav();

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.closest('[data-dismiss-banner]') && bannerEl) {
    try { sessionStorage.setItem(`nv-banner-${bannerEl.dataset.bannerId}`, '1'); } catch {}
    bannerEl.remove();
    return;
  }
  const link = target.closest<HTMLAnchorElement>('a[href]');
  if (link && !link.target && !event.metaKey && !event.ctrlKey && !event.shiftKey
    && link.origin === location.origin && link.pathname !== location.pathname && routeBar) {
    routeBar.dataset.loading = 'true';
  }
});

const copyTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
document.onclick = async (event) => {
  const btn = (event.target as Element).closest?.<HTMLElement>('[data-copy],[data-cfg]');
  if (!btn) return;
  const { copy, cfg, slug } = btn.dataset;
  sendBeaconEvent(cfg ? 'configure' : 'copy', cfg || slug || detailSlug);
  if (!copy) return;

  const ok = await copyText(copy);
  const tip = btn.nextElementSibling;
  clearTimeout(copyTimers.get(btn));
  btn.dataset.state = ok ? 'copied' : 'failed';
  if (tip) tip.textContent = ok ? '' : 'Failed';
  copyTimers.set(btn, setTimeout(() => { delete btn.dataset.state; if (tip) tip.textContent = ''; }, 1800));
};

const searchInput = getById<HTMLInputElement>('dir-search');
if (searchInput) {
  document.onkeydown = (event) => {
    const inField = /INPUT|TEXTAREA|SELECT/.test((event.target as Element).tagName);
    if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !inField) {
      event.preventDefault();
      searchInput.focus();
    } else if (event.key === 'Escape' && document.activeElement === searchInput) {
      if (searchInput.value) { searchInput.value = ''; searchInput.oninput?.(new InputEvent('input')); }
      else searchInput.blur();
    }
  };
}

const grid = getById('directory-grid');
if (grid) {
  const sortMenu = getById('sort-menu');
  const sortTrigger = getById('sort-trigger');
  const setSortOpen = (open: boolean) => {
    if (!sortMenu || !sortTrigger) return;
    sortMenu.dataset.open = String(open);
    sortTrigger.setAttribute('aria-expanded', String(open));
  };

  sortTrigger?.addEventListener('click', (e) => { e.stopPropagation(); setSortOpen(sortMenu?.dataset.open !== 'true'); });
  document.addEventListener('click', (e) => {
    if (sortMenu?.dataset.open === 'true' && !sortMenu.contains(e.target as Node) && !sortTrigger?.contains(e.target as Node)) setSortOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sortMenu?.dataset.open === 'true') { setSortOpen(false); sortTrigger?.focus(); }
  });

  const cards = [...grid.querySelectorAll<HTMLElement>('[data-entry]')];
  const typeButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-type-btn]')];
  const langButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-lang-btn]')];
  const langSelect = document.querySelector<HTMLSelectElement>('[data-lang-select]');
  const sortSelect = document.querySelector<HTMLSelectElement>('[data-sort]');
  const sortButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-sort-opt]')];
  const defaults = { q: '', type: 'all', lang: 'all', sort: 'default' };
  const state: Record<string, string> = { ...defaults };
  const params = new URLSearchParams(location.search);
  const pLang = params.get('lang');
  if (searchInput) searchInput.value = state.q = params.get('q') ?? '';
  if (typeButtons.some((b) => b.dataset.typeBtn === params.get('type'))) state.type = params.get('type')!;
  if (pLang && (langButtons.some((b) => b.dataset.langBtn === pLang) || [...(langSelect?.options ?? [])].some((o) => o.value === pLang))) state.lang = pLang;
  if (sortButtons.some((b) => b.dataset.sortOpt === params.get('sort'))) state.sort = params.get('sort')!;
  const cmpStr = (a: HTMLElement, b: HTMLElement, key: string) => a.dataset[key]!.localeCompare(b.dataset[key]!);
  const cmpNum = (a: HTMLElement, b: HTMLElement, key: string) => +a.dataset[key]! - +b.dataset[key]!;
  let lastOrder = '';
  function renderDirectory(): void {
    const query = state.q.trim().toLowerCase();
    const order = state.sort;
    const reorder = order !== lastOrder;
    if (reorder) {
      cards.sort((a, b) =>
        order === 'name' ? cmpStr(a, b, 'name') : order === 'scrapers' ? cmpNum(b, a, 'scrapers')
        : order === 'recent' ? cmpStr(b, a, 'verified') : cmpNum(a, b, 'status') || cmpNum(a, b, 'order') || cmpStr(a, b, 'name'));
      lastOrder = order;
    }
    let visibleCount = 0;
    for (const card of cards) {
      const { kind, langs, search } = card.dataset;
      const show = (state.type === 'all' || kind === state.type) && (state.lang === 'all' || (langs ?? '').split(',').includes(state.lang)) && (!query || (search ?? '').includes(query));
      card.hidden = !show;
      if (show) visibleCount++;
      if (reorder) grid!.append(card);
    }
    getById('result-count')!.textContent = `DIRECTORY \u2022 ${visibleCount}`;
    getById('empty-state')!.hidden = visibleCount > 0;
    typeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.typeBtn === state.type)));
    langButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.langBtn === state.lang)));
    if (langSelect && langSelect.value !== state.lang) langSelect.value = state.lang;
    if (sortSelect && sortSelect.value !== order) sortSelect.value = order;
    sortButtons.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.sortOpt === order)));
    getById('sort-label')!.textContent = sortButtons.find((b) => b.dataset.sortOpt === order)?.dataset.sortText ?? 'Featured';
    const next = new URLSearchParams();
    for (const [k, defVal] of Object.entries(defaults)) { const val = state[k].trim(); if (val && val !== defVal) next.set(k, val); }
    history.replaceState(null, '', next.size ? `?${next}` : location.pathname);
  }
  const apply = () => renderDirectory();
  typeButtons.forEach((b) => { b.onclick = () => { state.type = b.dataset.typeBtn!; apply(); }; });
  langButtons.forEach((b) => { b.onclick = () => { state.lang = b.dataset.langBtn!; apply(); }; });
  langSelect?.addEventListener('change', () => { state.lang = langSelect.value; apply(); });
  sortSelect?.addEventListener('change', () => { state.sort = sortSelect.value; apply(); });
  sortButtons.forEach((b) => { b.onclick = () => { state.sort = b.dataset.sortOpt!; setSortOpen(false); apply(); }; });
  if (searchInput) searchInput.oninput = () => { state.q = searchInput.value; apply(); };
  getById('reset-filters')!.onclick = () => { Object.assign(state, defaults); if (searchInput) searchInput.value = ''; apply(); };
  renderDirectory();
}
