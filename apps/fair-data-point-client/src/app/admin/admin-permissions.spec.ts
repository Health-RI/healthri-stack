import type { Me } from '../core/me.model';
import { isAdmin } from './admin-permissions';

const me = (roles: string[]): Me =>
  ({ sub: 'someone', roles, preferred_username: 'someone' }) as Me;

describe('isAdmin', () => {
  it('is true only for someone with the admin role', () => {
    expect(isAdmin(me(['admin']))).toBe(true);
    expect(isAdmin(me(['schema-curator']))).toBe(false);
    expect(isAdmin(me([]))).toBe(false);
  });

  it('is false for a visitor who is not signed in', () => {
    expect(isAdmin(null)).toBe(false);
    expect(isAdmin(undefined)).toBe(false);
  });
});
