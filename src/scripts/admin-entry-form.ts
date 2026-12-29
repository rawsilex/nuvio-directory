import type { ToastFn } from './admin-toast';
import { initLangInput } from './lang-input';

type ApiPost = (action: string, body: Record<string, unknown>) => Promise<{ ok: boolean; status: number; data: any }>;
type SetBusy = (btn: HTMLButtonElement | null | undefined, busy: boolean) => void;
type CloseDlg = (dlg: HTMLDialogElement | null) => void;

export function initEntryForm(
  apiPost: ApiPost,
  toast: ToastFn,
  setBusy: SetBusy,
  closeDialog: CloseDlg,
): { openModal: (entry?: Record<string, any>) => void } {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const modal = $<HTMLDialogElement>('entry-modal');
  const form = $<HTMLFormElement>('entry-form');
  const langInput = initLangInput(form.querySelector<HTMLElement>('[data-lang-widget="e-lang"]'));
  const val = (id: string) => ($<HTMLInputElement>(id)).value.trim();
  const setVal = (id: string, v: string) => { ($<HTMLInputElement>(id)).value = v; };
  const probeStatus = $('e-probe-status');
  const errBox = $('e-error');
  let probedScrapers: Array<{ name: string; icon?: string }> = [];
  let probedAddon: { addonId?: string; version?: string; types?: string[]; resources?: string[] } = {};

  const syncReqCfg = () => {
    const cfg = $<HTMLInputElement>('e-req-config').checked;
    $('e-manifest-wrap').hidden = cfg;
    $('e-config-wrap').hidden = !cfg;
  };
  $<HTMLInputElement>('e-req-config').onchange = syncReqCfg;

  const setProbeMsg = (text: string, tone: 'ok' | 'err' | 'busy' | '') => {
    probeStatus.textContent = text;
    if (tone) probeStatus.dataset.tone = tone;
    else delete probeStatus.dataset.tone;
  };

  const openModal = (entry?: Record<string, any>) => {
    form.reset();
    errBox.hidden = true;
    setProbeMsg('', '');
    probedScrapers = Array.isArray(entry?.scrapers) ? entry.scrapers : [];
    probedAddon = { addonId: entry?.addonId, version: entry?.version, types: entry?.types, resources: entry?.resources };
    $('entry-modal-title').textContent = entry ? `Edit ${entry.name}` : 'New Entry';
    setVal('e-slug', entry?.slug ?? '');
    ($<HTMLInputElement>('e-slug')).readOnly = Boolean(entry);
    setVal('e-kind', entry?.kind ?? 'plugin');
    setVal('e-name', entry?.name ?? '');
    setVal('e-author', entry?.author ?? '');
    setVal('e-desc', entry?.description ?? '');
    $<HTMLInputElement>('e-req-config').checked = Boolean(entry?.requiresConfig);
    $<HTMLInputElement>('e-oss').checked = Boolean(entry?.openSource);
    setVal('e-manifest', entry?.manifestUrl ?? '');
    setVal('e-configure', entry?.configureUrl ?? '');
    setVal('e-config-note', entry?.configNote ?? '');
    setVal('e-icon', entry?.iconUrl ?? '');
    setVal('e-website', entry?.websiteUrl ?? '');
    setVal('e-repo', entry?.repoUrl ?? '');
    setVal('e-license', entry?.license ?? '');
    setVal('e-visibility', entry?.visibility ?? 'live');
    setVal('e-admin-note', entry?.adminNote ?? '');
    langInput.setValues(Array.isArray(entry?.languages) ? entry.languages : ['multi']);
    syncReqCfg();
    modal.showModal();
  };

  const runProbe = async (btnId: string, urlId: string, reqCfg: boolean) => {
    const probeBtn = $<HTMLButtonElement>(btnId);
    if (probeBtn.getAttribute('aria-busy') === 'true') return;
    const url = val(urlId);
    if (!url) {
      const msg = `Enter a ${reqCfg ? 'configuration' : 'manifest'} URL first.`;
      setProbeMsg(msg, 'err');
      toast(msg, 'warning', 'probe');
      return;
    }
    setBusy(probeBtn, true);
    setProbeMsg(reqCfg ? 'Checking setup page…' : 'Testing manifest…', 'busy');
    toast(reqCfg ? 'Checking setup page…' : 'Testing manifest…', 'info', 'probe');
    const res = await apiPost('probe', { kind: val('e-kind'), url, requiresConfig: reqCfg });
    setBusy(probeBtn, false);
    const r = res.data?.result;
    const ms = typeof r?.latencyMs === 'number' ? ` (${r.latencyMs}ms)` : '';
    if (!res.ok || (!reqCfg && !r?.parsed)) {
      const err = `Unreachable — ${r?.error ?? res.data?.error ?? 'failed'}`;
      setProbeMsg(err, 'err');
      toast(err, 'error', 'probe');
      return;
    }
    if (reqCfg) {
      const okMsg = `Reachable \u2022 setup page${ms}`;
      setProbeMsg(okMsg, 'ok');
      toast(okMsg, 'success', 'probe');
      return;
    }
    const p = r.parsed;
    if (p.name && !val('e-name')) setVal('e-name', p.name);
    if (p.description && !val('e-desc')) setVal('e-desc', p.description);
    if (Array.isArray(p.scrapers)) {
      probedScrapers = p.scrapers;
      const n = p.scrapers.length;
      const okMsg = `Reachable \u2022 ${n} ${n === 1 ? 'scraper' : 'scrapers'}${ms}`;
      setProbeMsg(okMsg, 'ok');
      toast(okMsg, 'success', 'probe');
    } else {
      probedAddon = { addonId: p.addonId, version: p.version, types: p.types, resources: p.resources };
      const okMsg = `Reachable \u2022 ${p.addonId} v${p.version}${ms}`;
      setProbeMsg(okMsg, 'ok');
      toast(okMsg, 'success', 'probe');
    }
  };

  $('e-probe-btn').onclick = () => void runProbe('e-probe-btn', 'e-manifest', false);
  $('e-probe-cfg-btn').onclick = () => void runProbe('e-probe-cfg-btn', 'e-configure', true);

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = $<HTMLButtonElement>('e-save-btn');
    if (btn.getAttribute('aria-busy') === 'true') return;
    errBox.hidden = true;
    const languages = langInput.getValues();
    if (!languages.length) {
      errBox.textContent = 'Select or add at least one language.';
      errBox.hidden = false;
      return;
    }
    const reqCfg = $<HTMLInputElement>('e-req-config').checked;
    const payload = {
      slug: val('e-slug'), kind: val('e-kind'), name: val('e-name'), author: val('e-author'),
      description: val('e-desc'), languages, requiresConfig: reqCfg,
      manifestUrl: reqCfg ? '' : val('e-manifest'), configureUrl: reqCfg ? val('e-configure') : '',
      configNote: reqCfg ? val('e-config-note') : '', openSource: $<HTMLInputElement>('e-oss').checked,
      repoUrl: val('e-repo'), license: val('e-license'), websiteUrl: val('e-website'), iconUrl: val('e-icon'),
      visibility: val('e-visibility'), adminNote: val('e-admin-note'),
      scrapers: probedScrapers, ...probedAddon,
    };
    setBusy(btn, true);
    const res = await apiPost('entry', payload);
    if (!res.ok) {
      setBusy(btn, false);
      const msg = res.data?.error ?? 'Save failed.';
      errBox.textContent = msg;
      errBox.hidden = false;
      toast(msg, 'error');
      return;
    }
    closeDialog(modal);
    location.reload();
  };

  return { openModal };
}
