import type { User } from '../db/schema.js';

export type PublicUser = Pick<
  User,
  'id' | 'email' | 'firstName' | 'lastName' | 'role' | 'status' | 'locale' | 'adminId' | 'lastLoginAt' | 'createdAt'
>;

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
  };
}
