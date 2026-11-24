import { expect, test } from '@playwright/test';
import { callApi, createUnlinkedResource, updateResource } from './support/api-client';

/** A seeded user with the realm's `admin` role, the only role that may read the audit log. */
const ADMIN_USER = { username: 'adminuser', password: 'adminuser' } as const;
const AUDIT_LOG_PAGE = '/admin/audit-log';
const NOT_AN_ADMIN_MESSAGE = 'Only admins can see the audit log.';

/** A dataset record describing `iri`, titled `title`. */
function dataset(iri: string, title: string): string {
  return `@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dct: <http://purl.org/dc/terms/> .
<${iri}> a dcat:Dataset ; dct:title "${title}" .`;
}

test.describe('audit log', () => {
  test.describe('as an admin', () => {
    // Starts signed out, so the page's own sign-in can be done as the admin.
    test.use({ storageState: { cookies: [], origins: [] } });

    test('an admin sees an edit appear in the audit log', async ({ page, request }) => {
      const stamp = String(Date.now());
      const iri = `urn:e2e:audit-log:${stamp}`;
      const title = `Audited dataset ${stamp}`;
      // Arranged through the API as the test user: one record, then an edit to its title.
      const id = await createUnlinkedResource(request, dataset(iri, title));
      await updateResource(request, id, dataset(iri, `${title}, renamed`));

      await page.goto(AUDIT_LOG_PAGE);
      await page.waitForURL(/\/realms\/healthri\/protocol\/openid-connect\/auth/);
      await page.locator('#username').fill(ADMIN_USER.username);
      await page.locator('#password').fill(ADMIN_USER.password);
      await page.locator('#kc-login').click();

      await expect(page.getByRole('heading', { name: 'Audit log', level: 1 })).toBeVisible();
      await page.getByLabel('Action').selectOption({ label: 'Record updated' });
      await page.getByRole('button', { name: 'Filter' }).click();
      await expect(page).toHaveURL(/action=resource_updated/);

      const row = page.getByRole('row').filter({ hasText: `${title}, renamed` });
      await expect(row).toContainText('testuser');
      await expect(row).toContainText('Record updated');
      await expect(row).toContainText('title');
      await expect(row.getByRole('link', { name: `${title}, renamed` })).toHaveAttribute(
        'href',
        `/resources/${id}`,
      );
    });
  });

  test('a non-admin cannot reach the page or the API', async ({ page, request }) => {
    // Signed in as the test user, a schema curator but not an admin.
    await page.goto(AUDIT_LOG_PAGE);

    await expect(page).not.toHaveURL(/audit-log/);
    await expect(page.getByText(NOT_AN_ADMIN_MESSAGE)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
    expect((await callApi(request, '/audit-log')).status).toBe(403);
  });
});
