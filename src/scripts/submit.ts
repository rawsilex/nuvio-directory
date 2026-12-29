import { checkHttpsUrl, copyText } from './client';
import { initLangInput } from './lang-input';

const form = document.getElementById('submit-form') as HTMLFormElement | null;
if (form) {
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const fieldVal = (id: string) => byId<HTMLInputElement>(`f-${id}`).value?.trim() ?? '';
  const fieldChecked = (id: string) => byId<HTMLInputElement>(`f-${id}`).checked;
  const checkedValues = (name: string) => [...form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)].map((el) => el.value);

  const previewImg = byId<HTMLImageElement>('prev-img');
  const errorBox = byId('form-error');
  const successBox = byId('form-success');
  const receiptPanel = byId('output-panel');
  const submitBtn = byId<HTMLButtonElement>('submit-btn');
  const copyReqBtn = byId<HTMLButtonElement>('copy-req-btn');
  const langInput = initLangInput(form.querySelector<HTMLElement>('[data-lang-widget="languages"]'), () => syncPreview());
  let activeRequestId = '';
  const setSubmitting = (busy: boolean) => {
    submitBtn.disabled = busy;
    submitBtn.classList.toggle('is-loading', busy);
    if (busy) submitBtn.setAttribute('aria-busy', 'true');
    else submitBtn.removeAttribute('aria-busy');
  };

  const showToast = (message: string, isError = false) => {
    const host = document.getElementById('toast-host');
    if (!host) return;
    const toast = Object.assign(document.createElement('div'), { className: 'toast', textContent: message });
    if (isError) toast.dataset.tone = 'err';
    host.append(toast);
    setTimeout(() => toast.remove(), 3500);
  };

  const showReceipt = (requestId: string, statusLabel: string, summary: string) => {
    activeRequestId = requestId;
    byId('req-id-value').textContent = requestId;
    byId('req-status-label').textContent = statusLabel;
    byId('req-summary').textContent = summary;
    receiptPanel.hidden = false;
    receiptPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const collectUrls = (): Array<[string, string, string, boolean?]> => {
    const list: Array<[string, string, string, boolean?]> = [];
    const reqCfg = fieldChecked('req-config');
    if (fieldVal('icon')) list.push([fieldVal('icon'), 'Icon URL', 'icon']);
    list.push(reqCfg ? [fieldVal('configure'), 'Configuration URL', 'configure'] : [fieldVal('manifest'), 'Manifest URL', 'manifest']);
    if (!reqCfg && fieldVal('site')) list.push([fieldVal('site'), 'Website URL', 'site']);
    if (fieldChecked('open-source')) list.push([fieldVal('repo'), 'Repository URL', 'repo', true]);
    return list;
  };

  const syncPreview = () => {
    const mode = checkedValues('mode')[0];
    const isPlugin = checkedValues('kind')[0] === 'plugin';
    const reqCfg = fieldChecked('req-config');
    const openSource = fieldChecked('open-source');
    const name = fieldVal('name');
    const author = fieldVal('author');
    const description = fieldVal('desc');
    const icon = fieldVal('icon');
    const langLabels = langInput.getLabels();
    const displayName = name || 'Your Extension';

    byId('existing-wrap').hidden = mode !== 'update';
    byId('manifest-wrap').hidden = reqCfg;
    byId('site-wrap').hidden = reqCfg;
    byId('config-wrap').hidden = !reqCfg;
    byId('oss-wrap').hidden = !openSource;
    byId('prev-oss').hidden = !openSource;
    byId('desc-counter').textContent = `${description.length}/160`;
    byId('prev-name').textContent = displayName;
    byId('prev-meta').textContent = `${author || 'Author'} \u2022 ${langLabels[0] ?? 'Select language'}`;
    byId('prev-desc').textContent = description || (reqCfg && fieldVal('config-note')) || 'Short description preview appears here as you type.';
    byId('prev-action').textContent = reqCfg ? 'Configure ↗' : 'Copy';
    byId('prev-kind').textContent = isPlugin ? 'JS Plugin' : 'HTTP Add-on';
    byId('prev-compat').textContent = isPlugin ? 'Direct Build' : 'All Platforms';
    byId('prev-initials').textContent = displayName.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || 'YE';

    const showIcon = Boolean(icon && !checkHttpsUrl(icon, 'Icon URL'));
    showIcon ? (previewImg.src = icon) : previewImg.removeAttribute('src');
    previewImg.hidden = !showIcon;
    byId('prev-initials').hidden = showIcon;
    const checks = [
      Boolean(name && author && (mode !== 'update' || fieldVal('existing'))), Boolean(fieldVal('contact')),
      Boolean(description && langLabels.length),
      collectUrls().every(([url, label, , repoOnly]) => Boolean(url) && !checkHttpsUrl(url, label, repoOnly)),
      fieldChecked('rules'),
    ];
    ['id', 'contact', 'meta', 'url', 'rules'].forEach((id, idx) => { byId(`chk-${id}`).dataset.done = String(checks[idx]); });
    byId('ready-count').textContent = `${checks.filter(Boolean).length} / 5`;
  };

  const showError = (message: string, focusFieldId?: string) => {
    errorBox.textContent = message;
    errorBox.hidden = false;
    successBox.hidden = true;
    if (focusFieldId) {
      const input = byId(`f-${focusFieldId}`);
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    } else errorBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  previewImg.onerror = () => { previewImg.hidden = true; byId('prev-initials').hidden = false; };
  form.oninput = form.onchange = (ev) => { (ev.target as HTMLElement)?.removeAttribute('aria-invalid'); syncPreview(); };
  form.onreset = () => requestAnimationFrame(() => {
    errorBox.hidden = true;
    successBox.hidden = true;
    langInput.setValues([]);
    form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
    syncPreview();
  });
  syncPreview();

  form.onsubmit = async (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    successBox.hidden = true;
    const mode = checkedValues('mode')[0] ?? 'new';
    const kind = checkedValues('kind')[0] ?? 'plugin';
    const isUpdate = mode === 'update';
    const reqCfg = fieldChecked('req-config');
    const openSource = fieldChecked('open-source');
    const name = fieldVal('name');
    const languages = langInput.getValues();

    const required: Array<[unknown, string, string]> = [
      [!isUpdate || fieldVal('existing'), 'existing', 'Existing entry'], [name, 'name', 'Name'],
      [fieldVal('author'), 'author', 'Author'], [fieldVal('contact'), 'contact', 'Contact'],
      [fieldVal('desc'), 'desc', 'Summary'], [languages.length, '', 'Language'], [fieldChecked('rules'), 'rules', 'Rules'],
    ];
    for (const [ok, id, label] of required) if (!ok) return showError(`${label} required.`, id || undefined);
    for (const [url, label, id, repoOnly] of collectUrls()) {
      const err = checkHttpsUrl(url, label, repoOnly);
      if (err) return showError(err, id);
    }

    if (submitBtn.getAttribute('aria-busy') === 'true') return;
    setSubmitting(true);
    const summary = `${name} \u2022 ${kind === 'plugin' ? 'JS Plugin' : 'HTTP Add-on'}`;
    const payload = {
      mode, targetSlug: isUpdate ? fieldVal('existing') : '', kind, name,
      author: fieldVal('author'), contactHandle: fieldVal('contact'), description: fieldVal('desc'),
      notes: fieldVal('notes'), languages, contentTypes: checkedValues('contentTypes'),
      accessModel: checkedValues('accessModel'), requiresConfig: reqCfg,
      manifestUrl: reqCfg ? '' : fieldVal('manifest'), configureUrl: reqCfg ? fieldVal('configure') : '',
      configNote: reqCfg ? fieldVal('config-note') : '', websiteUrl: reqCfg ? '' : fieldVal('site'),
      iconUrl: fieldVal('icon'), openSource, repoUrl: openSource ? fieldVal('repo') : '',
      license: openSource ? fieldVal('license') : '', rules: fieldChecked('rules'), hp: fieldVal('hp'),
    };
    try {
      const res = await fetch('/api/submissions/', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({})) as { ok?: boolean; id?: number; requestId?: string; duplicate?: boolean; error?: string };
      if (res.ok && data.ok) {
        const requestId = data.requestId || `NUV-${String(data.id ?? 0).padStart(4, '0')}`;
        successBox.textContent = `Submitted for review. Your Request ID is ${requestId}.`;
        showReceipt(requestId, 'Queued for review', summary);
        showToast(`Request ${requestId} submitted`);
        form.reset();
        successBox.hidden = false;
      } else if (data.duplicate && data.requestId) {
        showError(data.error || `Already pending review (${data.requestId}).`);
        showReceipt(data.requestId, 'Already pending review', summary);
        showToast(`Already queued as ${data.requestId}`, true);
      } else {
        const msg = data.error || `Submission failed (HTTP ${res.status}).`;
        showError(msg);
        showToast(msg, true);
      }
    } catch {
      showError('Could not reach the review queue. Please try again in a moment.');
      showToast('Connection error', true);
    } finally {
      setSubmitting(false);
    }
  };

  window.addEventListener('pageshow', () => setSubmitting(false));
  copyReqBtn.onclick = async () => {
    if (!activeRequestId) return;
    const ok = await copyText(activeRequestId);
    copyReqBtn.dataset.state = ok ? 'copied' : 'failed';
    byId('copy-req-status').textContent = ok ? 'Copied' : 'Failed';
    showToast(ok ? `Copied ${activeRequestId}` : 'Copy failed', !ok);
    setTimeout(() => { delete copyReqBtn.dataset.state; byId('copy-req-status').textContent = ''; }, 1800);
  };
}
