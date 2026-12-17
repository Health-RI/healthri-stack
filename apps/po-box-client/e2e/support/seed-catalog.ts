import { execFileSync } from 'node:child_process';
import { workspaceRoot } from '@nx/devkit';

/** Where the PO Box server listens (see `playwright.config.mts`). */
const poBoxServerUrl = 'http://localhost:8094';
/** The products and projects the specs run against: the Health-RI ones, as the app is first used. */
const productsFile = 'tools/po-box-seed/products.json';

/**
 * Runs once before the specs, after Playwright has started the stack: adds the products and
 * projects through the server's API, as the Atlassian stand-in's signed-in editor. The server
 * starts with none, as a new environment does, and the e2e database is emptied every time it
 * starts; an id that is there already (a server that was left running) is left as it is.
 */
export default function seedCatalog(): void {
  execFileSync('cargo', ['run', '--quiet', '-p', 'po-box-seed'], {
    cwd: workspaceRoot,
    stdio: 'inherit',
    // Signs in through the Atlassian stand-in: a session cookie of the developer's own must not
    // leak into a test run.
    env: {
      ...process.env,
      PO_BOX_URL: poBoxServerUrl,
      PRODUCTS_FILE: productsFile,
      PO_BOX_SESSION_COOKIE: '',
    },
  });
}
