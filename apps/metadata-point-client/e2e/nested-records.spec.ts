import { test, expect } from '@playwright/test';
import { createReleasedSchema, createResourceLinkedTo } from './support/api-client';
import { openRdfTab, openSchemasTab } from './support/resource-page';
import { chooseSchema } from './support/schema-picker';

/** Each profile also has an Agent class, so the form is opened for the Dataset directly. */
const DATASET = encodeURIComponent('http://www.w3.org/ns/dcat#Dataset');

const PREFIXES = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix ex: <urn:e2e:nested:> .
`;

// Health-RI's way: the publisher is described by a node shape, whose target class is the Agent.
const NODE_PROFILE = `${PREFIXES}
ex:DatasetShape a sh:NodeShape ;
    sh:targetClass dcat:Dataset ;
    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] ;
    sh:property [ sh:path dct:publisher ; sh:name "publisher" ; sh:minCount 1 ; sh:maxCount 1 ;
                  sh:node ex:AgentShape ] .
ex:AgentShape a sh:NodeShape ;
    sh:targetClass foaf:Agent ;
    sh:property [ sh:path foaf:name ; sh:name "name" ; sh:minCount 1 ] ;
    sh:property [ sh:path foaf:homepage ; sh:name "homepage" ; sh:nodeKind sh:IRI ] .
`;

// DCAT-AP's way: the publisher must be an instance of foaf:Agent, and every Agent has a name.
const CLASS_PROFILE = `${PREFIXES}
ex:DatasetShape a sh:NodeShape ;
    sh:targetClass dcat:Dataset ;
    sh:property [ sh:path dct:title ; sh:minCount 1 ] ;
    sh:property [ sh:path dct:publisher ; sh:class foaf:Agent ; sh:minCount 1 ] .
ex:AgentShape a sh:NodeShape ;
    sh:targetClass foaf:Agent ;
    sh:property [ sh:path foaf:name ; sh:minCount 1 ] .
`;

// The data steward's blocker: the form took a publisher as one line of text, so the record matched
// the profile it was made with and was refused by DCAT-AP ("must refer to a record of type
// Agent"). The publisher is now a record of its own, which satisfies both ways of describing it.
test('a publisher entered in the form is a record that both kinds of profile accept', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const nodeProfile = await createReleasedSchema(
    request,
    `E2E Node Profile ${suffix}`,
    NODE_PROFILE,
  );
  const classProfile = await createReleasedSchema(
    request,
    `E2E Class Profile ${suffix}`,
    CLASS_PROFILE,
  );

  await page.goto(`/schemas/${nodeProfile.id}/resources/create?type=${DATASET}`);
  await page.getByLabel('Title').first().fill(`E2E Asthma cohort ${suffix}`);
  const publisher = page.getByRole('group', { name: 'publisher' });
  await publisher.getByLabel('name').first().fill(`UMC Biobank ${suffix}`);
  await page.getByRole('button', { name: 'Create resource' }).click();
  await expect(page).toHaveURL(/\/resources\/[0-9a-f-]+$/);

  await openSchemasTab(page);
  await chooseSchema(page, 'Add schema', classProfile.label);
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(page.getByText(`Conforms to ${classProfile.label}`)).toBeVisible();
  await expect(page.getByText(`Conforms to ${nodeProfile.label}`)).toBeVisible();

  await openRdfTab(page);
  const document = page.locator('pre');
  await expect(document).toContainText(`UMC Biobank ${suffix}`);
  await expect(document).toContainText('http://xmlns.com/foaf/0.1/Agent');
});

test('editing a publisher changes its record in place and keeps one publisher', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const profile = await createReleasedSchema(request, `E2E Node Edit ${suffix}`, NODE_PROFILE);

  await page.goto(`/schemas/${profile.id}/resources/create?type=${DATASET}`);
  await page.getByLabel('Title').first().fill(`E2E Registry ${suffix}`);
  await page
    .getByRole('group', { name: 'publisher' })
    .getByLabel('name')
    .first()
    .fill(`Old name ${suffix}`);
  await page.getByRole('button', { name: 'Create resource' }).click();
  await expect(page).toHaveURL(/\/resources\/[0-9a-f-]+$/);
  const recordUrl = page.url();

  await page.goto(`${recordUrl}/edit`);
  const publisher = page.getByRole('group', { name: 'publisher' });
  await expect(publisher.getByLabel('name').first()).toHaveValue(`Old name ${suffix}`);
  await publisher.getByLabel('name').first().fill(`New name ${suffix}`);
  await publisher.getByText('More about this publisher').click();
  await publisher.getByLabel('homepage').fill('https://example.org/biobank');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Your changes are saved.')).toBeVisible();

  await openRdfTab(page);
  const document = page.locator('pre');
  await expect(document).toContainText(`New name ${suffix}`);
  await expect(document).not.toContainText(`Old name ${suffix}`);
  await expect(document).toContainText('https://example.org/biobank');
  // Still one publisher: the stored record was changed, not joined by a second one.
  const text = (await document.textContent()) ?? '';
  expect(text.match(/publisher/g)).toHaveLength(1);
});

// A record carrying two profiles is edited against both: Health-RI's way says a theme is a web
// address, DCAT-AP's way that it is a concept with a label. The form asks for both (the address
// first and required), and saving keeps both links.
const THEMED_NODE_PROFILE = NODE_PROFILE.replace(
  '    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] ;',
  `    sh:property [ sh:path dct:title ; sh:name "Title" ; sh:minCount 1 ] ;
    sh:property [ sh:path dcat:theme ; sh:name "theme" ; sh:minCount 1 ; sh:nodeKind sh:IRI ] ;`,
);
const THEMED_CLASS_PROFILE = `${CLASS_PROFILE}
@prefix skos: <http://www.w3.org/2004/02/skos/core#> .
ex:DatasetThemeShape a sh:NodeShape ;
    sh:targetClass dcat:Dataset ;
    sh:property [ sh:path dcat:theme ; sh:class skos:Concept ] .
ex:ConceptShape a sh:NodeShape ;
    sh:targetClass skos:Concept ;
    sh:property [ sh:path skos:prefLabel ; sh:name "label" ; sh:minCount 1 ] .
`;

test('an edit of a record linked to two profiles asks for both and keeps both links', async ({
  page,
  request,
}) => {
  const suffix = Date.now();
  const nodeProfile = await createReleasedSchema(
    request,
    `E2E Themed Node ${suffix}`,
    THEMED_NODE_PROFILE,
  );
  const classProfile = await createReleasedSchema(
    request,
    `E2E Themed Class ${suffix}`,
    THEMED_CLASS_PROFILE,
  );
  const theme = 'http://publications.europa.eu/resource/authority/data-theme/HEAL';
  const id = await createResourceLinkedTo(
    request,
    [nodeProfile.id, classProfile.id],
    `@prefix dct: <http://purl.org/dc/terms/> . @prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> . @prefix skos: <http://www.w3.org/2004/02/skos/core#> .
<urn:e2e:nested:dataset:${suffix}> a dcat:Dataset ; dct:title "E2E Two profiles ${suffix}" ;
  dcat:theme <${theme}> ;
  dct:publisher [ a foaf:Agent ; foaf:name "Org ${suffix}" ] .
<${theme}> a skos:Concept ; skos:prefLabel "Health"@en .`,
  );

  await page.goto(`/resources/${id}/edit`);
  await expect(page.getByText('Checked against')).toContainText(nodeProfile.label);
  await expect(page.getByText('Checked against')).toContainText(classProfile.label);
  const themeRecord = page.getByRole('group', { name: 'theme' });
  await expect(themeRecord.getByLabel('Web address', { exact: true })).toHaveValue(theme);
  await expect(themeRecord.getByLabel('label').first()).toHaveValue('Health');

  await page.getByLabel('Title').first().fill(`E2E Two profiles, edited ${suffix}`);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Your changes are saved.')).toBeVisible();
  await expect(page.getByText(`Conforms to ${nodeProfile.label}`)).toBeVisible();
  await expect(page.getByText(`Conforms to ${classProfile.label}`)).toBeVisible();
});
