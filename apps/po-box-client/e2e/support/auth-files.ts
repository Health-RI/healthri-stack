// Where auth.setup.ts saves each logged-in session. Kept out of the setup file itself:
// Playwright refuses a spec that imports another file declaring tests.
export const ownerAuthFile = './e2e/.auth/owner.json';
export const visitorAuthFile = './e2e/.auth/visitor.json';
