import { stripAdminFields, type Visibility } from './catalog.ts';
import { logAudit } from './db.ts';
import { isDeveloperContact } from './developers.ts';
import { notifySubmissionDecision } from './discord.ts';
import { getAdminEntry, upsertEntry } from './entries-db.ts';
import { normalizeLanguageList, toStoredLanguages } from './languages.ts';
import { mergeWithLkg, probeEndpoint } from './probe.ts';
import { getNextSortOrder } from './reorder.ts';
import { getSubmission, slugify, updateSubmissionStatus } from './submissions.ts';

export async function reviewSubmissionAction(
  id: number,
  decision: 'approve_live' | 'approve_hold' | 'reject',
  reviewNote?: string,
): Promise<{ ok: boolean; status: number; error?: string; slug?: string }> {
  const sub = await getSubmission(id);
  if (!sub) return { ok: false, status: 404, error: 'Submission not found.' };
  if (sub.status !== 'pending') return { ok: false, status: 409, error: 'Submission already reviewed.' };

  if (decision === 'reject') {
    const updated = await updateSubmissionStatus(id, 'rejected', reviewNote);
    if (!updated) return { ok: false, status: 409, error: 'Submission already reviewed.' };
    await logAudit('submission_reject', `#${id}:${sub.name}`, reviewNote);
    await notifySubmissionDecision({
      outcome: 'rejected',
      kind: sub.kind,
      name: sub.name,
      author: sub.payload.author,
      contactHandle: sub.contactHandle,
      reviewNote,
      threadId: sub.discordThreadId,
    });
    return { ok: true, status: 200 };
  }

  let p = sub.payload;
  let name = sub.name;
  const targetSlug = sub.mode === 'update' && sub.targetSlug ? sub.targetSlug : slugify(sub.name);
  const existing = await getAdminEntry(targetSlug);
  if (sub.mode === 'update') {
    if (!sub.targetSlug) return { ok: false, status: 400, error: 'Missing target slug for update request.' };
    if (!existing) return { ok: false, status: 400, error: `Target entry "${sub.targetSlug}" no longer exists.` };
  }
  if (existing && isDeveloperContact(sub.contactHandle)) {
    name = existing.name;
    p = {
      ...p,
      author: existing.author,
      description: existing.description ?? '',
      notes: existing.notes ?? '',
      languages: existing.languages,
      configNote: existing.configNote ?? '',
      contentTypes: existing.contentTypes,
      accessModel: existing.accessModel,
      license: existing.license ?? '',
      openSource: Boolean(existing.openSource || p.repoUrl),
    };
  }
  const probeUrl = p.requiresConfig ? p.configureUrl : p.manifestUrl;
  const probe = probeUrl
    ? await probeEndpoint(sub.kind, probeUrl, Boolean(p.requiresConfig))
    : { ok: false, parsed: null, configReachable: false };
  const langCheck = normalizeLanguageList(p.languages ?? []);
  const cleanLanguages = langCheck.ok ? toStoredLanguages(langCheck.value) : ['multi'];
  const order = existing ? existing.order : await getNextSortOrder();
  const merged = mergeWithLkg(
    existing ? stripAdminFields(existing) : undefined,
    {
      kind: sub.kind,
      slug: targetSlug,
      name,
      author: p.author || 'Community',
      languages: cleanLanguages,
      manifestUrl: p.requiresConfig ? undefined : (p.manifestUrl || undefined),
      requiresConfig: Boolean(p.requiresConfig),
      configureUrl: p.requiresConfig ? (p.configureUrl || undefined) : undefined,
      configNote: p.requiresConfig ? (p.configNote || undefined) : undefined,
      openSource: Boolean(p.openSource),
      repoUrl: p.repoUrl || undefined,
      license: p.license || undefined,
      order,
      description: p.description || undefined,
      iconUrl: p.iconUrl || undefined,
      websiteUrl: p.websiteUrl || undefined,
    },
    probe.parsed,
    new Date().toISOString(),
    probe.configReachable,
  );
  const visibility: Visibility = decision === 'approve_live' ? 'live' : 'held';
  await upsertEntry({
    ...merged,
    order,
    status: existing && !probe.ok ? existing.status : merged.status,
    visibility,
    adminNote: visibility === 'held' ? (reviewNote || 'Approved from submission queue on hold.') : undefined,
    notes: p.notes || existing?.notes,
    contentTypes: p.contentTypes ?? existing?.contentTypes ?? [],
    accessModel: p.accessModel ?? existing?.accessModel ?? [],
  });
  const updated = await updateSubmissionStatus(id, 'approved', reviewNote);
  if (!updated) return { ok: false, status: 409, error: 'Submission already reviewed.' };
  await logAudit(decision === 'approve_live' ? 'submission_approve_live' : 'submission_approve_hold', targetSlug, `#${id} ${sub.name}`);
  await notifySubmissionDecision({
    outcome: decision === 'approve_live' ? 'approved_live' : 'approved_held',
    kind: sub.kind,
    name: sub.name,
    slug: targetSlug,
    openSource: Boolean(p.openSource),
    repoUrl: p.repoUrl || null,
    license: p.license || null,
    reviewNote,
    threadId: sub.discordThreadId,
  });
  return { ok: true, status: 200, slug: targetSlug };
}
