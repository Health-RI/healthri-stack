import { test, expect } from '@playwright/test';

test('the overview lists every service with the live counts of each filter', async ({ page }) => {
  await page.goto('/services');

  await expect(page.getByText('65 services')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Training & begeleiding \(39\)/ })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Tools \(26\)/ })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Datagebruiker \(47\)/ })).toBeVisible();
});

test('choosing a filter narrows the list and is kept in the URL', async ({ page }) => {
  await page.goto('/services');

  await page.getByRole('checkbox', { name: /Tools/ }).check();

  await expect(page.getByText('26 services')).toBeVisible();
  // The same parameters the previous portal used, so links to a filtered list keep working.
  await expect(page).toHaveURL(/f%5B0%5D=service_category(:|%3A)3/);

  await page.reload();
  await expect(page.getByRole('checkbox', { name: /Tools/ })).toBeChecked();
  await expect(page.getByText('26 services')).toBeVisible();
});

test('a filtered link from the front page opens already filtered', async ({ page }) => {
  await page.goto('/');

  await page.getByRole('link', { name: 'Tools ter ondersteuning' }).click();

  await expect(page.getByText('26 services')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Tools/ })).toBeChecked();
});

test('searching filters the list by what was typed', async ({ page }) => {
  await page.goto('/services');

  await page.getByRole('searchbox', { name: 'Zoeken' }).fill('myDRE');
  await page.getByRole('button', { name: 'Zoeken' }).click();

  await expect(page.getByRole('heading', { name: /myDRE/ }).first()).toBeVisible();
  await expect(page).toHaveURL(/rendered_item=myDRE/);
  await expect(page.getByText('65 services')).toBeHidden();
});

test('pages through the results', async ({ page }) => {
  await page.goto('/services');

  await expect(page.locator('pt-service-card')).toHaveCount(12);
  await page.getByRole('button', { name: '6' }).click();
  await expect(page.locator('pt-service-card')).toHaveCount(5);
  await expect(page).toHaveURL(/page=5/);
});

test('opening a service from the list lands on its page', async ({ page }) => {
  await page.goto('/services');

  await page.getByRole('link', { name: 'Health-RI myDRE' }).first().click();

  await expect(page).toHaveURL('/services/health-ri-mydre');
  await expect(page.getByRole('heading', { level: 1, name: 'Health-RI myDRE' })).toBeVisible();
});
