export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isAuthorizedAdminAccount(
  user: { role?: string | null; isOwner?: boolean | null } | null | undefined,
): boolean {
  return Boolean(user && user.role === 'admin' && user.isOwner === true);
}
