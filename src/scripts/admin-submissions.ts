import type { ToastFn } from './admin-toast';

type ApiPost = (action: string, body?: Record<string, unknown>) => Promise<{ ok: boolean; status: number; data: any }>;
type SetBusy = (btn: HTMLButtonElement | null | undefined, busy: boolean) => void;
type CloseDlg = (dlg: HTMLDialogElement | null) => void;

export function initSubmissionsUi(apiPost: ApiPost, toast: ToastFn, setBusy: SetBusy, closeDialog: CloseDlg): void {
  const doc = document;
  const rejectDialog = doc.getElementById('reject-dialog') as HTMLDialogElement | null;
  let rejectId = 0;

  doc.querySelectorAll<HTMLButtonElement>('[data-sub-probe]').forEach((btn) => {
    btn.onclick = async () => {
      if (btn.getAttribute('aria-busy') === 'true') return;
      setBusy(btn, true);
      const msgEl = btn.closest('article')?.querySelector<HTMLElement>('[data-probe-msg]');
      if (msgEl) { msgEl.textContent = 'Testing…'; msgEl.dataset.tone = 'busy'; }
      toast('Testing manifest…', 'info', 'probe');
      const res = await apiPost('probe', { kind: btn.dataset.kind, url: btn.dataset.url, requiresConfig: btn.dataset.cfg === 'true' });
      setBusy(btn, false);
      const r = res.data?.result;
      const ms = typeof r?.latencyMs === 'number' ? ` (${r.latencyMs}ms)` : '';
      const p = r?.parsed;
      const n = Array.isArray(p?.scrapers) ? p.scrapers.length : 0;
      const text = res.ok
        ? (Array.isArray(p?.scrapers) ? `Reachable \u2022 ${n} ${n === 1 ? 'scraper' : 'scrapers'}${ms}` : p?.addonId ? `Reachable \u2022 ${p.addonId} v${p.version}${ms}` : `Reachable${ms}`)
        : `Unreachable — ${r?.error ?? res.data?.error ?? 'failed'}`;
      if (msgEl) { msgEl.textContent = text; msgEl.dataset.tone = res.ok ? 'ok' : 'err'; }
      toast(text, res.ok ? 'success' : 'error', 'probe');
    };
  });

  doc.querySelectorAll<HTMLButtonElement>('[data-sub-review]').forEach((btn) => {
    btn.onclick = async () => {
      if (btn.getAttribute('aria-busy') === 'true') return;
      const decision = btn.dataset.subReview!;
      const id = Number(btn.dataset.id);
      const article = btn.closest('article');
      const reviewNote = article?.querySelector<HTMLInputElement>('[data-sub-note]')?.value.trim() ?? '';
      if (decision === 'reject' && rejectDialog) {
        rejectId = id;
        (doc.getElementById('reject-note') as HTMLTextAreaElement).value = reviewNote;
        rejectDialog.showModal();
        return;
      }
      const peers = [...(article?.querySelectorAll<HTMLButtonElement>('[data-sub-review]') ?? [])];
      peers.forEach((p) => { p.disabled = true; });
      setBusy(btn, true);
      const res = await apiPost('submission-review', { id, decision, ...(reviewNote ? { reviewNote } : {}) });
      if (res.ok) location.reload();
      else { peers.forEach((p) => { p.disabled = false; }); setBusy(btn, false); toast(res.data.error, 'error'); }
    };
  });

  const rejectForm = doc.getElementById('reject-form') as HTMLFormElement | null;
  if (rejectForm && rejectDialog) {
    rejectForm.onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = rejectForm.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (btn?.getAttribute('aria-busy') === 'true') return;
      setBusy(btn, true);
      const reviewNote = (doc.getElementById('reject-note') as HTMLTextAreaElement).value.trim();
      const res = await apiPost('submission-review', { id: rejectId, decision: 'reject', reviewNote });
      if (res.ok) { closeDialog(rejectDialog); location.reload(); }
      else { setBusy(btn, false); toast(res.data.error, 'error'); }
    };
  }
}
