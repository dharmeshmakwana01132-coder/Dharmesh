export const OWNER_EMAIL = (process.env.OWNER_EMAIL || 'sam266800@gmail.com')
  .trim()
  .toLowerCase();

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isDesignatedOwnerEmail(email: string): boolean {
  return normalizeEmail(email) === OWNER_EMAIL;
}

export function isAuthorizedAdminAccount(
  user: { email?: string | null; role?: string | null } | null | undefined,
): boolean {
  if (!user || user.role !== 'admin' || typeof user.email !== 'string') {
    return false;
  }
  return isDesignatedOwnerEmail(user.email);
}
