import type { User } from '../db/schema.js';

export type PublicUser = Pick<
  User,
  'id' | 'email' | 'firstName' | 'lastName' | 'role' | 'status' | 'locale' | 'adminId' | 'lastLoginAt' | 'createdAt'
> & { avatarPath: string | null };

/** Path of the profile photo, relative to the API (`/avatars/<token>`), or null. */
export const avatarPath = (u: Pick<User, 'avatarToken'>) => (u.avatarToken ? `/avatars/${u.avatarToken}` : null);

export function toPublicUser(u: User): PublicUser {
  return {
    id: u.id,
    email: u.email,
    firstName: u.firstName,
    lastName: u.lastName,
    role: u.role,
    status: u.status,
    locale: u.locale,
    adminId: u.adminId,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    avatarPath: avatarPath(u),
  };
}
