import { AudienceList, BroadcastImportPayload, Contact, MessagingPlatform } from '../types';

/**
 * Build a BroadcastImportPayload from selected CRM contacts.
 * Automatically picks the shared platform when all selected contacts belong to one channel.
 */
export function buildBroadcastImportFromContacts(
  selectedContacts: Contact[],
  options?: {
    targetMode?: 'broadcast' | 'campaign';
    audienceId?: string;
    sourceLabel?: string;
  }
): BroadcastImportPayload | null {
  const clean = selectedContacts.filter(Boolean);
  if (clean.length === 0) return null;

  const uniquePlatforms = Array.from(
    new Set(
      clean
        .map((c) => c.platform || (c.hasTelegram ? 'telegram' : undefined))
        .filter((p): p is MessagingPlatform => Boolean(p))
    )
  );
  const preferredPlatform: MessagingPlatform | 'all' =
    uniquePlatforms.length === 1 ? uniquePlatforms[0] : 'all';

  return {
    nonce: Date.now(),
    sourceLabel:
      options?.sourceLabel || `Contact Management (${clean.length} selected)`,
    preferredPlatform,
    contactIds: clean.map((c) => c.id),
    rowCount: clean.length,
    ...(options?.targetMode ? { targetMode: options.targetMode } : {}),
    ...(options?.audienceId ? { audienceId: options.audienceId } : {}),
  };
}

/**
 * Build an AudienceList so the Campaign module can immediately target the exact selected contacts.
 */
export function buildAudienceFromSelectedContacts(
  selectedContacts: Contact[],
  labelPrefix = 'Selected Contacts'
): AudienceList {
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  return {
    id: `aud_sel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: `${labelPrefix} (${selectedContacts.length}) · ${stamp}`,
    description: 'Created automatically from Contact Management bulk selection.',
    contactIds: selectedContacts.map((c) => c.id),
    source: 'Contact Management',
    createdAt: new Date().toISOString().slice(0, 10),
  };
}
