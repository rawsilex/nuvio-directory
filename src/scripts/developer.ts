import { initLangInput } from './lang-input';

const post = async (action: string, body: Record<string, unknown>) => {
  try {
    const res = await fetch(`/api/developer/${action}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
};

const onSubmit = (form: HTMLFormElement, run: (values: Record<string, string>) => Promise<string>) => {
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector<HTMLButtonElement>('button:not([type="button"])')!;
    const msg = form.querySelector<HTMLElement>('[data-msg]')!;
    btn.disabled = true;
    msg.textContent = 'Working…';
    msg.textContent = await run(Object.fromEntries(new FormData(form)) as Record<string, string>);
    btn.disabled = false;
  });
};

const login = document.querySelector<HTMLFormElement>('#dev-login');
if (login) onSubmit(login, async (v) => {
  const data = await post('login', v);
  if (data.ok) location.reload();
  return data.ok ? 'Signed in.' : data.error;
});

document.querySelectorAll<HTMLFormElement>('[data-dev-entry]').forEach((form) => {
  const langs = initLangInput(form.querySelector<HTMLElement>('[data-lang-widget="languages"]'));
  langs.setValues(JSON.parse(form.dataset.langs ?? '[]'));
  onSubmit(form, async (v) => {
    const data = await post('save', { ...v, languages: langs.getValues(), slug: form.dataset.devEntry });
    if (!data.ok) return data.error;
    return data.review ? 'Saved. Link changes were sent for review.' : 'Saved.';
  });
});

const password = document.querySelector<HTMLFormElement>('#dev-password');
if (password) onSubmit(password, async (v) => {
  const data = await post('password', v);
  if (data.ok) password.reset();
  return data.ok ? 'Password updated.' : data.error;
});

document.querySelector('#dev-logout')?.addEventListener('click', async () => {
  await post('logout', {});
  location.reload();
});
