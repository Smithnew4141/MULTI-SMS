/**
 * Pure helpers for sequential multi-message broadcast rotation (anti-ban).
 */

export function normalizeMessageVariants(
  messageText: unknown,
  messageVariants: unknown,
  maxVariants = 25
): string[] {
  const fromArray = Array.isArray(messageVariants)
    ? messageVariants
        .map((v) => String(v ?? '').trim())
        .filter((v) => v.length > 0)
        .slice(0, maxVariants)
    : [];
  if (fromArray.length > 0) return fromArray;
  const fallback = String(messageText ?? '').trim();
  return fallback ? [fallback] : [];
}

export function resolveRotatedTemplate(
  variants: string[],
  fallbackText: string,
  index: number
): string {
  if (Array.isArray(variants) && variants.length > 0) {
    return variants[Math.abs(index) % variants.length];
  }
  return String(fallbackText || '');
}
