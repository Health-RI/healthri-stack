// Where auth.setup.ts saves each logged-in session. Kept out of the setup file itself:
// Playwright refuses a spec that imports another file declaring tests.
export const userAuthFile = './e2e/.auth/user.json';
export const adminAuthFile = './e2e/.auth/admin.json';
