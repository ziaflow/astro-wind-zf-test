import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export type CloseLead = {
  email: string;
  name?: string;
  company?: string;
  phone?: string;
  message?: string;
  submissionId?: string;
};
export type Lookup = { kind: 'exact'; leadId: string } | { kind: 'absent' } | { kind: 'uncertain' };
export type Claim = { status: string; close_lead_id: string | null };
export interface CloseStore {
  ensure(identity: string, submissionId: string): Promise<void>;
  read(identity: string): Promise<Claim>;
  transition(identity: string, from: string, to: string, leadId?: string): Promise<boolean>;
}

export const closeIdentity = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

// Only the request that atomically changes pending to checking may touch Close.
export async function syncClose(
  store: CloseStore,
  submissionId: string,
  lead: CloseLead,
  lookup: (email: string) => Promise<Lookup>,
  create: (lead: CloseLead) => Promise<string>
): Promise<Claim> {
  const identity = closeIdentity(lead.email);
  await store.ensure(identity, submissionId);
  const previous = await store.read(identity);
  if (!['pending', 'failed'].includes(previous.status)) return previous;
  if (!(await store.transition(identity, previous.status, 'checking'))) return store.read(identity);
  let match: Lookup;
  try {
    match = await lookup(lead.email);
  } catch {
    await store.transition(identity, 'checking', 'failed');
    return store.read(identity);
  }
  if (match.kind === 'uncertain') {
    await store.transition(identity, 'checking', 'uncertain');
  } else if (match.kind === 'exact') {
    await store.transition(identity, 'checking', 'matched', match.leadId);
  } else if (await store.transition(identity, 'checking', 'creating')) {
    try {
      const id = await create(lead);
      if (!id) throw new Error('Close did not return a lead id');
      await store.transition(identity, 'creating', 'created', id);
    } catch {
      // The provider may have committed even when its response was lost.
      await store.transition(identity, 'creating', 'uncertain');
    }
  }
  return store.read(identity);
}

export function closeStore(database: SupabaseClient): CloseStore {
  return {
    async ensure(identity, submissionId) {
      const { error } = await database
        .from('close_sync_identities')
        .upsert(
          { identity_hash: identity, first_submission_id: submissionId },
          { onConflict: 'identity_hash', ignoreDuplicates: true }
        );
      if (error) throw new Error('Close identity could not be recorded');
    },
    async read(identity) {
      const { data, error } = await database
        .from('close_sync_identities')
        .select('status, close_lead_id')
        .eq('identity_hash', identity)
        .single();
      if (error || !data) throw new Error('Close identity unavailable');
      return data;
    },
    async transition(identity, from, to, leadId) {
      const { data, error } = await database
        .from('close_sync_identities')
        .update({ status: to, close_lead_id: leadId || null, updated_at: new Date().toISOString() })
        .eq('identity_hash', identity)
        .eq('status', from)
        .select('identity_hash');
      if (error) throw new Error('Close identity could not be updated');
      return data?.length === 1;
    },
  };
}

// A complete contact enumeration is still subject to the owner's coverage approval.
export async function lookupClose(email: string, key: string): Promise<Lookup> {
  const ids = new Set<string>();
  let sameDomain = false;
  for (let skip = 0; skip < 10000; skip += 100) {
    const response = await fetch(
      `https://api.close.com/api/v1/contact/?_limit=100&_skip=${skip}&_fields=id,lead_id,emails`,
      {
        headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!response.ok) throw new Error('Close lookup failed');
    const page = await response.json();
    if (!Array.isArray(page.data) || typeof page.has_more !== 'boolean') return { kind: 'uncertain' };
    for (const contact of page.data) {
      if (!contact || !Array.isArray(contact.emails) || typeof contact.lead_id !== 'string' || !contact.lead_id.trim())
        return { kind: 'uncertain' };
      for (const item of contact.emails) {
        if (!item || typeof item.email !== 'string') return { kind: 'uncertain' };
        const candidate = item.email.trim().toLowerCase();
        const target = email.trim().toLowerCase();
        if (candidate === target) ids.add(contact.lead_id);
        else if (candidate.split('@')[1] === target.split('@')[1]) sameDomain = true;
      }
    }
    if (!page.has_more) {
      if (ids.size === 1) return { kind: 'exact', leadId: [...ids][0] };
      // Offset pagination is not a snapshot; concurrent CRM changes can shift later pages.
      if (ids.size || sameDomain || skip > 0) return { kind: 'uncertain' };
      const leads = await fetch('https://api.close.com/api/v1/lead/?_limit=100&_skip=0&_fields=id,url', {
        headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!leads.ok) throw new Error('Close lead lookup failed');
      const candidates = await leads.json();
      if (!Array.isArray(candidates.data) || candidates.has_more !== false) return { kind: 'uncertain' };
      const domain = email.trim().toLowerCase().split('@')[1];
      for (const candidate of candidates.data) {
        if (!candidate || typeof candidate !== 'object') return { kind: 'uncertain' };
        if (candidate.url == null || candidate.url === '') continue;
        if (typeof candidate.url !== 'string') return { kind: 'uncertain' };
        try {
          const host = new URL(candidate.url.includes('://') ? candidate.url : `https://${candidate.url}`).hostname
            .toLowerCase()
            .replace(/^www\./, '');
          if (host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`))
            return { kind: 'uncertain' };
        } catch {
          return { kind: 'uncertain' };
        }
      }
      return { kind: 'absent' };
    }
    if (page.data.length !== 100) return { kind: 'uncertain' };
  }
  return { kind: 'uncertain' };
}

export async function createClose(lead: CloseLead, key: string): Promise<string> {
  const response = await fetch('https://api.close.com/api/v1/lead/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`,
    },
    body: JSON.stringify({
      name: lead.company || lead.name || lead.email,
      description: `Website inquiry ${lead.submissionId || ''}\n${lead.message || ''}`,
      contacts: [
        {
          name: lead.name || '',
          emails: [{ email: lead.email, type: 'office' }],
          ...(lead.phone ? { phones: [{ phone: lead.phone, type: 'office' }] } : {}),
        },
      ],
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('Close creation not confirmed');
  const data = await response.json();
  if (typeof data.id !== 'string' || !data.id) throw new Error('Close lead id unavailable');
  return data.id;
}
