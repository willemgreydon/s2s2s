// Centralized, typed role→permission model. Pure (no DB import) so it is safe
// to unit-test and to reason about in isolation. The server authorization
// service (lib/server/auth.ts) is the only enforcement point; this file is the
// single source of truth for WHAT each workspace role may do.

export const ROLES = ['OWNER', 'ADMIN', 'EDITOR', 'REVIEWER', 'PUBLISHER', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];
export function isRole(v: string): v is Role { return (ROLES as readonly string[]).includes(v); }

// Only permissions mapped to actually-implemented operations are listed. The
// vocabulary extends cleanly for later phases; we deliberately do not invent
// endpoints to represent unused permissions.
export const PERMISSIONS = [
  'workspace.read',
  'members.read',
  'members.manage',
  'content.read',
  'content.create',
  'content.update',
  'review.decide',
  'channels.read',
  'channels.manage',
  'publications.read',
  'publications.schedule',
  'publications.cancel',
  'audit.read',
  'settings.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

// Read set shared by every member of a workspace.
const READ: Permission[] = ['workspace.read', 'members.read', 'content.read', 'channels.read', 'publications.read', 'audit.read'];

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  // OWNER/ADMIN: full operational + member administration. OWNER additionally
  // governs settings; neither is a platform-wide superadmin (that is modeled
  // separately on the user, not here).
  OWNER: [...READ, 'members.manage', 'content.create', 'content.update', 'review.decide', 'channels.manage', 'publications.schedule', 'publications.cancel', 'settings.manage'],
  ADMIN: [...READ, 'members.manage', 'content.create', 'content.update', 'review.decide', 'channels.manage', 'publications.schedule', 'publications.cancel'],
  EDITOR: [...READ, 'content.create', 'content.update'],
  REVIEWER: [...READ, 'review.decide'],
  PUBLISHER: [...READ, 'publications.schedule', 'publications.cancel'],
  VIEWER: [...READ],
};

const PERMISSION_SETS: Record<Role, Set<Permission>> = Object.fromEntries(
  ROLES.map(r => [r, new Set(ROLE_PERMISSIONS[r])])
) as Record<Role, Set<Permission>>;

export function roleHas(role: Role, permission: Permission): boolean {
  return PERMISSION_SETS[role].has(permission);
}

export function permissionsFor(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}
