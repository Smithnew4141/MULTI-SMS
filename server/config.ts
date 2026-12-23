/**
 * Centralized server environment configuration.
 * Keep all privileged emails, URLs, and optional data paths driven by environment variables.
 */

export function getAuthorizedAdminEmail(): string {
  return String(process.env.ADMIN_GOOGLE_EMAIL || '').trim().toLowerCase();
}

export function getAuthorizedAdminEmails(): string[] {
  const list = new Set<string>();
  const primary = getAuthorizedAdminEmail();
  if (primary) list.add(primary);
  const extra = String(process.env.ADMIN_BOOTSTRAP_EMAILS || '');
  for (const part of extra.split(',')) {
    const email = part.trim().toLowerCase();
    if (email && email.includes('@')) list.add(email);
  }
  return Array.from(list);
}

export function getConfiguredPublicBaseUrl(): string {
  const configured = String(process.env.PUBLIC_APP_URL || process.env.APP_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(configured)) {
    return configured;
  }
  return '';
}

export function getGeoIpDataFilePath(): string {
  return String(process.env.GEOIP_DATA_FILE || '').trim();
}

export function shouldUseTelegramWss(): boolean {
  const raw = String(process.env.TELEGRAM_USE_WSS || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

