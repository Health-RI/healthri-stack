import type { Me } from '../core/me.model';
import { canManageSources } from './source-admin-role';

const me = (roles: string[]): Me => ({ sub: 's', roles, preferred_username: null, email: null });

describe('canManageSources', () => {
  it('is granted by the admin role', () => {
    expect(canManageSources(me(['admin']))).toBe(true);
  });

  it('is not granted without it', () => {
    expect(canManageSources(me([]))).toBe(false);
    expect(canManageSources(me(['user']))).toBe(false);
  });
});
