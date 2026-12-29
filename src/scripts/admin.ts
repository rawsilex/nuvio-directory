import { initDevelopersUi } from './admin-developers';
import { initEntriesUi } from './admin-entries';
import { initOpsUi } from './admin-ops';
import { initSubmissionsUi } from './admin-submissions';
import { createToastHost } from './admin-toast';

const doc = document;
const portal = doc.body.dataset.adminPortal ?? '';
const toast = createToastHost('admin-toast-host');

const apiPost = async (action: string, body: Record<string, unknown> = {}) => {
  try {
    const res = await fetch(`/${portal}/api/${action}`, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !data.error) data.error = `Request failed (HTTP ${res.status}).`;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'Network error. Please try again.' } };
  }
};

const setBusy = (btn: HTMLButtonElement | null | undefined, busy: boolean) => {
  if (!btn) return;
  btn.disabled = busy;
  if (busy) btn.setAttribute('aria-busy', 'true');
  else btn.removeAttribute('aria-busy');
};

let displayTransitionSupport: boolean | undefined;
const canTransitionDisplay = () => {
  if (displayTransitionSupport !== undefined) return displayTransitionSupport;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !doc.body) return false;
  const probe = doc.createElement('div');
  probe.style.setProperty('transition', 'display 1s allow-discrete');
  probe.style.display = 'block';
  doc.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  displayTransitionSupport = getComputedStyle(probe).display === 'block';
  probe.remove();
  return displayTransitionSupport;
};

const supportsTopLayerExit = () => Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();

const closeDialog = (dlg: HTMLDialogElement | null) => {
  if (!dlg || !dlg.open || dlg.hasAttribute('data-closing')) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || supportsTopLayerExit()) {
    dlg.close();
    return;
  }
  dlg.setAttribute('data-closing', '');
  const animations = dlg.getAnimations({ subtree: true });
  const finish = () => {
    if (!dlg.hasAttribute('data-closing')) return;
    dlg.removeAttribute('data-closing');
    if (dlg.open) dlg.close();
  };
  if (animations.length === 0) {
    setTimeout(finish, 220);
    return;
  }
  Promise.race([
    Promise.allSettled(animations.map((a) => a.finished)),
    new Promise((resolve) => setTimeout(resolve, 260)),
  ]).then(finish);
};

const hideImg = (el: EventTarget | null) => {
  if (!(el instanceof HTMLImageElement) || !('imgFallback' in el.dataset)) return;
  el.hidden = true;
  el.nextElementSibling?.removeAttribute('hidden');
};
doc.addEventListener('error', (e) => hideImg(e.target), true);
for (const i of doc.images) if (i.complete && i.naturalWidth < 2) hideImg(i);

const routeBar = doc.getElementById('route-progress');
const prefetched = new Set<string>();
const prefetchHref = (link: HTMLAnchorElement) => {
  if (link.target || link.origin !== location.origin) return;
  if (link.pathname === location.pathname || link.pathname.includes('/api/')) return;
  if (!link.pathname.startsWith(`/${portal}/`)) return;
  const href = link.href;
  if (prefetched.has(href)) return;
  prefetched.add(href);
  const el = doc.createElement('link');
  el.rel = 'prefetch';
  el.as = 'document';
  el.href = href;
  doc.head.appendChild(el);
};

doc.querySelectorAll<HTMLAnchorElement>('[data-adm-nav]').forEach((link) => {
  link.addEventListener('pointerdown', () => prefetchHref(link), { passive: true });
  link.addEventListener('mouseenter', () => prefetchHref(link), { passive: true });
});

doc.addEventListener('click', (ev) => {
  const link = (ev.target as Element)?.closest?.<HTMLAnchorElement>('a[href]');
  if (link && !link.target && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey
    && link.origin === location.origin && link.pathname !== location.pathname
    && !link.pathname.includes('/api/') && routeBar) {
    routeBar.dataset.loading = 'true';
  }
});

const drawer = doc.getElementById('admin-drawer') as HTMLDialogElement | null;
const drawerOpen = doc.getElementById('admin-drawer-open') as HTMLButtonElement | null;
let restoreDrawerFocus = true;

if (drawer && drawerOpen) {
  drawerOpen.onclick = () => {
    restoreDrawerFocus = true;
    drawer.showModal();
    drawerOpen.setAttribute('aria-expanded', 'true');
    doc.documentElement.classList.add('nav-locked');
  };
  doc.getElementById('admin-drawer-close')?.addEventListener('click', () => closeDialog(drawer));
  drawer.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => {
    restoreDrawerFocus = false;
    closeDialog(drawer);
  }));
  drawer.addEventListener('close', () => {
    drawerOpen.setAttribute('aria-expanded', 'false');
    doc.documentElement.classList.remove('nav-locked');
    if (restoreDrawerFocus && window.innerWidth < 1024) drawerOpen.focus({ preventScroll: true });
    restoreDrawerFocus = true;
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth >= 1024 && drawer.open) {
      restoreDrawerFocus = false;
      drawer.close();
    }
  }, { passive: true });
}

window.addEventListener('pageshow', () => {
  if (routeBar) delete routeBar.dataset.loading;
  doc.documentElement.classList.remove('nav-locked');
  doc.querySelectorAll<HTMLButtonElement>('[aria-busy="true"]').forEach((b) => setBusy(b, false));
});

doc.querySelectorAll<HTMLDialogElement>('dialog').forEach((dlg) => {
  dlg.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    closeDialog(dlg);
  });
  if (dlg.getAttribute('closedby') === 'any') {
    dlg.addEventListener('click', (ev) => {
      if (ev.target !== dlg) return;
      if (dlg === drawer) {
        const sheet = dlg.querySelector('.adm-drawer-sheet');
        if (sheet) {
          const sr = sheet.getBoundingClientRect();
          if (ev.clientX <= sr.right) return;
        }
        closeDialog(dlg);
        return;
      }
      if (!('closedBy' in HTMLDialogElement.prototype)) {
        const r = dlg.getBoundingClientRect();
        if (ev.clientY < r.top || ev.clientY > r.bottom || ev.clientX < r.left || ev.clientX > r.right) closeDialog(dlg);
      }
    });
  }
});

const toggleTheme = () => {
  const next = doc.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('nuvio-theme', next); } catch {}
  doc.documentElement.dataset.theme = next;
};
doc.getElementById('theme-toggle')?.addEventListener('click', toggleTheme);
doc.querySelectorAll('[data-theme-btn]').forEach((el) => el.addEventListener('click', toggleTheme));

doc.querySelectorAll<HTMLButtonElement>('[data-close-dialog]').forEach((btn) => {
  btn.onclick = () => closeDialog(doc.getElementById(btn.dataset.closeDialog!) as HTMLDialogElement | null);
});
doc.querySelectorAll<HTMLButtonElement>('[data-admin-logout]').forEach((btn) => {
  btn.onclick = async () => {
    setBusy(btn, true);
    const res = await apiPost('logout');
    if (res.ok || res.status === 401) location.href = `/${portal}/`;
    else { toast(res.data.error, 'error'); setBusy(btn, false); }
  };
});

const loginForm = doc.getElementById('admin-login-form') as HTMLFormElement | null;
if (loginForm) {
  const tokenInput = doc.getElementById('admin-token-input') as HTMLInputElement;
  const toggleBtn = doc.getElementById('toggle-token-btn') as HTMLButtonElement;
  const errBox = doc.getElementById('login-error')!;
  const submitBtn = doc.getElementById('login-submit') as HTMLButtonElement;
  toggleBtn.onclick = () => {
    const show = tokenInput.type === 'password';
    tokenInput.type = show ? 'text' : 'password';
    toggleBtn.setAttribute('aria-pressed', String(show));
    toggleBtn.setAttribute('aria-label', show ? 'Hide token' : 'Show token');
    const eyeShow = toggleBtn.querySelector<HTMLElement>('[data-eye-show]');
    const eyeHide = toggleBtn.querySelector<HTMLElement>('[data-eye-hide]');
    if (eyeShow) eyeShow.hidden = show;
    if (eyeHide) eyeHide.hidden = !show;
  };
  loginForm.onsubmit = async (ev) => {
    ev.preventDefault();
    if (submitBtn.getAttribute('aria-busy') === 'true') return;
    errBox.hidden = true;
    const token = tokenInput.value.trim();
    if (!token) { errBox.textContent = 'Enter your access token.'; errBox.hidden = false; tokenInput.focus(); return; }
    setBusy(submitBtn, true);
    const res = await apiPost('login', { token });
    if (res.ok) { window.location.assign(`/${loginForm.dataset.portal || portal}/`); return; }
    const msg = res.data?.error || 'Sign in failed. Please try again.';
    errBox.textContent = msg;
    errBox.hidden = false;
    toast(msg, 'error', 'login');
    setBusy(submitBtn, false);
    tokenInput.focus();
  };
}

initEntriesUi(apiPost, toast, setBusy, closeDialog);
initOpsUi(portal, apiPost, setBusy, toast, closeDialog);
initSubmissionsUi(apiPost, toast, setBusy, closeDialog);

initDevelopersUi(apiPost, toast);
