type ApiPost = (action: string, body?: Record<string, unknown>) => Promise<{ ok: boolean; data: any }>;

const toSlugs = (v: string) => v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

export function initDevelopersUi(apiPost: ApiPost, toast: (msg: string, tone: 'success' | 'error') => void) {
  const form = document.querySelector<HTMLFormElement>('#developer-form');
  if (!form) return;
  const secret = document.querySelector<HTMLElement>('#developer-secret')!;
  const showSecret = (username: string, password: string) => {
    secret.querySelector('code')!.textContent = `${location.origin}/developer/  \u2022  ${username}  \u2022  ${password}`;
    secret.hidden = false;
    secret.scrollIntoView({ block: 'nearest' });
  };
  secret.querySelector('[data-dev-done]')!.addEventListener('click', () => location.reload());

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const values = new FormData(form);
    const res = await apiPost('developer-create', { username: values.get('username'), slugs: toSlugs(String(values.get('slugs') ?? '')) });
    if (!res.ok) return toast(res.data.error, 'error');
    form.reset();
    showSecret(res.data.username, res.data.password);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-dev-op]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const row = btn.closest<HTMLElement>('[data-dev-id]')!;
      const op = btn.dataset.devOp!;
      const name = row.dataset.devName!;
      if ((op === 'delete' || op === 'reset') && !confirm(`${op === 'delete' ? 'Delete' : 'Reset the password for'} ${name}?`)) return;
      btn.disabled = true;
      const res = await apiPost('developer-update', { id: Number(row.dataset.devId), op, slugs: toSlugs(row.querySelector('input')!.value) });
      btn.disabled = false;
      if (!res.ok) return toast(res.data.error, 'error');
      if (op === 'reset') showSecret(name, res.data.password);
      else if (op === 'slugs') toast('Saved.', 'success');
      else location.reload();
    });
  });
}
