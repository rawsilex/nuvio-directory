export type AuditIconName = 'grid' | 'list' | 'inbox' | 'settings' | 'megaphone' | 'lock' | 'refresh';

const AUDIT_META: Record<string, [string, AuditIconName]> = {
  login: ['Signed in', 'lock'],
  developer_create: ['Created developer', 'lock'],
  developer_edit: ['Developer edit', 'list'],
  developer_slugs: ['Changed developer entries', 'lock'],
  developer_reset: ['Reset developer password', 'lock'],
  developer_disable: ['Disabled developer', 'lock'],
  developer_enable: ['Enabled developer', 'lock'],
  developer_delete: ['Deleted developer', 'lock'],
  logout: ['Signed out', 'lock'],
  entry_create: ['Added entry', 'list'],
  entry_update: ['Updated entry', 'list'],
  entry_live: ['Published entry', 'list'],
  entry_paused: ['Paused entry', 'list'],
  entry_held: ['Held entry', 'lock'],
  entry_remove: ['Removed entry', 'list'],
  sync_all: ['Synced manifests', 'refresh'],
  submission_approve_live: ['Approved live', 'inbox'],
  submission_approve_hold: ['Approved on hold', 'inbox'],
  submission_reject: ['Rejected submission', 'inbox'],
  'entries.reorder': ['Reordered entries', 'list'],
  announcement_save: ['Saved banner', 'megaphone'],
  announcement_delete: ['Deleted banner', 'megaphone'],
  settings_save: ['Updated settings', 'settings'],
  revoke_all_sessions: ['Revoked sessions', 'lock'],
  export_backup: ['Exported backup', 'settings'],
  'webhook.test': ['Tested webhook', 'refresh'],
};

export function auditMeta(action: string): [string, AuditIconName] {
  return AUDIT_META[action] ?? [action.replace(/[_.]/g, ' '), 'settings'];
}

export function formatRelativeAge(iso: string): string {
  const m = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}
