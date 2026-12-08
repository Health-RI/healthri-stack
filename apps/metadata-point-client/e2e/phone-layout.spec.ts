import { test, expect } from '@playwright/test';
import { createReleasedSchema, createResource } from './support/api-client';

// A phone: the narrowest width the layout is held to (WCAG 1.4.10 reflow is checked at 320 CSS px;
// 360 is the common small Android width).
const PHONE = { width: 360, height: 740 };

const SHACL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .

ex:Shape a sh:NodeShape ;
    sh:targetClass ex:PhoneThing ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] ;
    sh:property [ sh:path ex:contact ; sh:name "Contact" ] ;
    sh:property [ sh:path ex:access ; sh:name "Access" ; sh:in ( <https://example.org/a-very-long-vocabulary-address/that/keeps/going/and/going/PUBLIC> ) ] .
`;

async function expectNoSidewaysScroll(page: import('@playwright/test').Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('on a phone', () => {
  test.use({ viewport: PHONE });

  test('the front page does not scroll sideways', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test('a record, its edit form and its schema do not scroll sideways', async ({
    page,
    request,
  }) => {
    const suffix = Date.now();
    const schema = await createReleasedSchema(request, `E2E Phone Schema ${suffix}`, SHACL);
    const resourceId = await createResource(
      request,
      schema.id,
      `
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

<urn:e2e:phone:${suffix}> a ex:PhoneThing ;
    dct:title "Phone ${suffix}" ;
    ex:access <https://example.org/a-very-long-vocabulary-address/that/keeps/going/and/going/PUBLIC> ;
    ex:contact [ rdfs:label "Data Office" ; ex:homepage <https://example.org/a/long/address/${suffix}/that/must/wrap> ] .
`,
    );

    await page.goto(`/resources/${resourceId}`);
    await expect(page.getByRole('heading', { name: `Phone ${suffix}` })).toBeVisible();
    await expectNoSidewaysScroll(page);

    await page.goto(`/resources/${resourceId}/edit`);
    await expect(page.getByLabel('Title').first()).toBeVisible();
    await expectNoSidewaysScroll(page);

    await page.goto(`/schemas/${schema.id}`);
    await expect(page.getByRole('heading', { name: `E2E Phone Schema ${suffix}` })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expect(page.getByRole('region', { name: 'Classes this schema describes' })).toBeVisible();
  });

  test('the nested values of a record stack under their label', async ({ page, request }) => {
    const suffix = Date.now();
    const schema = await createReleasedSchema(request, `E2E Phone Stack ${suffix}`, SHACL);
    const resourceId = await createResource(
      request,
      schema.id,
      `
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <urn:e2e:> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

<urn:e2e:stack:${suffix}> a ex:PhoneThing ;
    dct:title "Stack ${suffix}" ;
    ex:contact [ rdfs:label "Data Office" ; ex:code "ROR-${suffix}" ] .
`,
    );

    await page.goto(`/resources/${resourceId}`);
    const label = page.getByText('code', { exact: true });
    const value = page.getByText(`ROR-${suffix}`);
    const [labelBox, valueBox] = await Promise.all([label.boundingBox(), value.boundingBox()]);
    // The value sits below its label, not beside it in a column too narrow to read.
    expect(valueBox?.y ?? 0).toBeGreaterThan(labelBox?.y ?? 0);
    expect(valueBox?.width ?? 0).toBeGreaterThan(150);
  });
});
