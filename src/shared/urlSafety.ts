export function sanitizeExternalHttpsUrl(
  rawUrl: string | null | undefined,
  allowedDomainSuffixes?: string[],
): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'https:') return '';
  if (parsed.username || parsed.password) return '';

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) return '';

  if (allowedDomainSuffixes && allowedDomainSuffixes.length > 0) {
    const allowed = allowedDomainSuffixes.some((suffix) => {
      const clean = suffix.toLowerCase().replace(/^\.+/, '');
      return hostname === clean || hostname.endsWith(`.${clean}`);
    });
    if (!allowed) return '';
  }

  return parsed.toString();
}

export function sanitizeUpiUri(rawUri: string | null | undefined): string {
  const trimmed = String(rawUri || '').trim();
  if (!trimmed) return '';
  if (/[\r\n\u0000-\u001F]/.test(trimmed)) return '';
  if (!trimmed.toLowerCase().startsWith('upi://pay?')) return '';

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'upi:') return '';
    return trimmed;
  } catch {
    return '';
  }
}
